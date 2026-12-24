import { authorizeUrl, generateKeyPair, keyPairFromSecret, readLoginCallback, signAction } from '@bqsu/core';
import type { GoogleConfig, KeyPair, LoginPurpose, LoginRequest, SignedAction } from '@bqsu/core';
import type { KeyValueStore, TabStore } from './storage';

/**
 * 網頁端唯一的登入模組。平台頁面、議員手機投票、選舉投票與參選登記都用它：
 * - startLogin 帶著要回到的頁面去 Google；
 * - initAuth 每次載入時呼叫一次，接住 Google 交回的 id_token，交給伺服器換登入憑證；
 * - 之後的請求帶登入憑證（能不能做只看帳號），修改另外附上這台裝置的簽章，寫進紀錄當證據。
 */

export interface AuthApi {
  login(body: { idToken: string; deviceId: string; deviceLabel: string }): Promise<{ token: string; account: AccountInfo; newDevice: boolean }>;
  /** 憑證失效回 null；連不上伺服器時丟出錯誤 */
  me(token: string): Promise<{ account: AccountInfo } | null>;
  logout(token: string): Promise<void>;
}

export interface AuthEnv {
  store: KeyValueStore;
  tab: TabStore;
  api: AuthApi;
  location: { origin: string; pathname: string; hash: string; assign(url: string): void };
  replaceHash(hash: string): void;
  now(): number;
  randomId(): string;
  /** 顯示在裝置紀錄的名稱，例：Chrome · Windows */
  deviceLabel(): string;
}

export interface AccountInfo {
  actor: string;
  email?: string;
  name?: string;
  devices?: Array<{ id: string; label: string; firstSeen: string; lastSeen: string; signedOutAt?: string }>;
}

export interface AuthState {
  device: KeyPair;
  /** 登入憑證；沒登入時 undefined */
  token?: string;
  account?: AccountInfo;
  /** 這次登入時，這個帳號第一次在這台裝置登入（提醒本人確認） */
  newDevice?: boolean;
  /** 連不上伺服器，顯示的是這台裝置上次的登入資料 */
  offline?: boolean;
  error?: string;
}

const DEVICE_KEY = 'device.secretKey';
const SESSION_KEY = 'auth.session';
const PENDING_KEY = 'auth.pending';

/** 這台裝置的簽章鑰：第一次開啟時產生，之後一直沿用；私鑰不離開這台裝置。公鑰 id 就是裝置代碼 */
export async function loadDevice(store: KeyValueStore): Promise<KeyPair> {
  const secret = await store.get<Uint8Array>(DEVICE_KEY);
  if (secret) return keyPairFromSecret(new Uint8Array(secret));
  const key = generateKeyPair();
  await store.set(DEVICE_KEY, key.secretKey);
  return key;
}

export interface StartOptions {
  /** 登入後回到哪一頁，預設目前這頁 */
  returnTo?: string;
  purpose?: LoginPurpose;
  loginHint?: string;
}

export async function startLogin(env: AuthEnv, config: GoogleConfig, opts: StartOptions = {}): Promise<void> {
  const device = await loadDevice(env.store);
  const request: LoginRequest = { state: env.randomId(), returnTo: opts.returnTo ?? env.location.hash, purpose: opts.purpose ?? 'member' };
  env.tab.set(PENDING_KEY, JSON.stringify(request));
  env.location.assign(authorizeUrl(config, env.location.origin + env.location.pathname, request, device.id, opts.loginHint));
}

function pendingRequest(tab: TabStore): LoginRequest | null {
  const raw = tab.get(PENDING_KEY);
  tab.delete(PENDING_KEY);
  try {
    return raw ? (JSON.parse(raw) as LoginRequest) : null;
  } catch {
    return null;
  }
}

interface SavedSession {
  token: string;
  account: AccountInfo;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 每次載入網頁時呼叫一次 */
export async function initAuth(env: AuthEnv): Promise<AuthState> {
  const device = await loadDevice(env.store);
  const cb = readLoginCallback(env.location.hash, /[#&](id_token|error)=/.test(env.location.hash) ? pendingRequest(env.tab) : null);
  if (cb.kind !== 'none') env.replaceHash(cb.returnTo);
  const saved = await env.store.get<SavedSession>(SESSION_KEY);

  if (cb.kind === 'token') {
    try {
      const r = await env.api.login({ idToken: cb.idToken, deviceId: device.id, deviceLabel: env.deviceLabel() });
      await env.store.set(SESSION_KEY, { token: r.token, account: r.account } satisfies SavedSession);
      return { device, token: r.token, account: r.account, newDevice: r.newDevice };
    } catch (e) {
      return { device, ...(saved ?? {}), error: errorText(e) };
    }
  }
  const base: AuthState = { device, ...(cb.kind === 'error' ? { error: cb.message } : {}) };
  if (!saved) return base;
  try {
    const me = await env.api.me(saved.token);
    if (!me) {
      // 憑證過期或這台裝置被登出了
      await env.store.delete(SESSION_KEY);
      return base;
    }
    await env.store.set(SESSION_KEY, { token: saved.token, account: me.account } satisfies SavedSession);
    return { ...base, token: saved.token, account: me.account };
  } catch {
    return { ...base, token: saved.token, account: saved.account, offline: true };
  }
}

export async function signOut(env: AuthEnv, state: AuthState): Promise<void> {
  if (state.token) await env.api.logout(state.token).catch(() => undefined);
  await env.store.delete(SESSION_KEY);
}

/** 送出修改前呼叫：這台裝置簽下要做的修改，伺服器存進紀錄 */
export const signChange = (state: AuthState, type: string, body: unknown, nowMs: number): SignedAction => signAction(type, body, state.device, new Date(nowMs).toISOString());

/** 從 User-Agent 猜一個好認的裝置名稱 */
export function describeDevice(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '瀏覽器';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}

async function call<T>(path: string, init: RequestInit = {}, token?: string): Promise<{ status: number; body: T & { error?: string } }> {
  const res = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as T & { error?: string } };
}

export const httpAuthApi: AuthApi = {
  async login(body) {
    const r = await call<{ token: string; account: AccountInfo; newDevice: boolean }>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) });
    if (r.status !== 200) throw new Error(r.body.error ?? `登入失敗（${r.status}）`);
    return r.body;
  },
  async me(token) {
    const r = await call<{ account: AccountInfo }>('/api/auth/me', {}, token);
    if (r.status === 401) return null;
    if (r.status !== 200) throw new Error(r.body.error ?? `HTTP ${r.status}`);
    return r.body;
  },
  async logout(token) {
    await call('/api/auth/logout', { method: 'POST' }, token);
  },
};

export function browserEnv(store: KeyValueStore, tab: TabStore, api: AuthApi = httpAuthApi): AuthEnv {
  return {
    store,
    tab,
    api,
    location: {
      get origin() {
        return location.origin;
      },
      get pathname() {
        return location.pathname;
      },
      get hash() {
        return location.hash;
      },
      assign: (url) => location.assign(url),
    },
    replaceHash: (hash) => history.replaceState(null, '', location.pathname + location.search + hash),
    now: () => Date.now(),
    randomId: () => crypto.randomUUID(),
    deviceLabel: () => describeDevice(navigator.userAgent),
  };
}
