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
  login(body: { idToken: string; deviceId: string; deviceLabel: string; shared: boolean }): Promise<{ token: string; account: AccountInfo; newDevice: boolean }>;
  /** 憑證失效回 null；連不上伺服器時丟出錯誤 */
  me(token: string): Promise<{ account: AccountInfo } | null>;
  logout(token: string): Promise<void>;
  /** 把自己的某台裝置登出 */
  signOutDevice(token: string, deviceId: string): Promise<void>;
  /** 全部裝置都登出（包含這台） */
  signOutAll(token: string): Promise<void>;
  /** 改自己某台裝置的名稱 */
  renameDevice(token: string, deviceId: string, label: string): Promise<void>;
  /** 存個人設定（主選單順序），跟著帳號走 */
  setPrefs(token: string, prefs: { nav?: string[] }): Promise<void>;
}

export interface AuthEnv {
  store: KeyValueStore;
  tab: TabStore;
  api: AuthApi;
  location: { origin: string; pathname: string; search: string; hash: string; assign(url: string): void };
  /** 換掉網址列（登入回來後回到原本那一頁），不重新載入 */
  replaceUrl(path: string): void;
  now(): number;
  randomId(): string;
  /** 顯示在裝置紀錄的名稱，例：Chrome · Windows */
  deviceLabel(): string;
}

export interface AccountInfo {
  actor: string;
  email?: string;
  name?: string;
  kind?: 'student' | 'organ';
  studentId?: string;
  grade?: string;
  devices?: Array<{ id: string; label: string; firstSeen: string; lastSeen: string; signedOutAt?: string; shared?: boolean }>;
  prefs?: { nav?: string[] };
}

export interface AuthState {
  device: KeyPair;
  /** 登入憑證；沒登入時 undefined */
  token?: string;
  account?: AccountInfo;
  /** 這次登入時，這個帳號第一次在這台裝置登入（提醒本人確認） */
  newDevice?: boolean;
  /** 這是公用電腦：登入只維持到關掉分頁 */
  shared?: boolean;
  /** 連不上伺服器，顯示的是這台裝置上次的登入資料 */
  offline?: boolean;
  error?: string;
}

const DEVICE_KEY = 'device.secretKey';
const SESSION_KEY = 'auth.session';
const PENDING_KEY = 'auth.pending';
const SHARED_KEY = 'auth.shared';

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
  /** 這是公用電腦：登入憑證只存在這個分頁，關掉就登出 */
  shared?: boolean;
}

export async function startLogin(env: AuthEnv, config: GoogleConfig, opts: StartOptions = {}): Promise<void> {
  const device = await loadDevice(env.store);
  const request: LoginRequest = { state: env.randomId(), returnTo: opts.returnTo ?? env.location.pathname + env.location.search, purpose: opts.purpose ?? 'member' };
  env.tab.set(PENDING_KEY, JSON.stringify({ ...request, shared: !!opts.shared }));
  // Google 一律交回網站根目錄，Google Cloud 只要登記一個轉址網址
  env.location.assign(authorizeUrl(config, `${env.location.origin}/`, request, device.id, opts.loginHint));
}

function pendingRequest(tab: TabStore): (LoginRequest & { shared?: boolean }) | null {
  const raw = tab.get(PENDING_KEY);
  tab.delete(PENDING_KEY);
  try {
    return raw ? (JSON.parse(raw) as LoginRequest & { shared?: boolean }) : null;
  } catch {
    return null;
  }
}

interface SavedSession {
  token: string;
  account: AccountInfo;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 公用電腦的登入只存在這個分頁；一般登入存在這台裝置 */
async function savedSession(env: AuthEnv): Promise<(SavedSession & { shared?: boolean }) | undefined> {
  const tab = env.tab.get(SHARED_KEY);
  if (tab) {
    try {
      return { ...(JSON.parse(tab) as SavedSession), shared: true };
    } catch {
      env.tab.delete(SHARED_KEY);
    }
  }
  return env.store.get<SavedSession>(SESSION_KEY);
}

async function saveSession(env: AuthEnv, s: SavedSession, shared: boolean): Promise<void> {
  if (shared) {
    env.tab.set(SHARED_KEY, JSON.stringify(s));
    await env.store.delete(SESSION_KEY);
  } else {
    env.tab.delete(SHARED_KEY);
    await env.store.set(SESSION_KEY, s);
  }
}

async function clearSession(env: AuthEnv): Promise<void> {
  env.tab.delete(SHARED_KEY);
  await env.store.delete(SESSION_KEY);
}

/** 每次載入網頁時呼叫一次 */
export async function initAuth(env: AuthEnv): Promise<AuthState> {
  const device = await loadDevice(env.store);
  const callback = /[#&](id_token|error)=/.test(env.location.hash);
  const pending = callback ? pendingRequest(env.tab) : null;
  const cb = readLoginCallback(env.location.hash, pending);
  if (cb.kind !== 'none') env.replaceUrl(cb.returnTo);
  const saved = await savedSession(env);

  if (cb.kind === 'token') {
    const shared = !!pending?.shared;
    try {
      const r = await env.api.login({ idToken: cb.idToken, deviceId: device.id, deviceLabel: env.deviceLabel(), shared });
      await saveSession(env, { token: r.token, account: r.account }, shared);
      return { device, token: r.token, account: r.account, newDevice: r.newDevice, ...(shared ? { shared } : {}) };
    } catch (e) {
      return { device, ...(saved ?? {}), error: errorText(e) };
    }
  }
  const base: AuthState = { device, ...(cb.kind === 'error' ? { error: cb.message } : {}) };
  if (!saved) return base;
  const { shared, token } = saved;
  try {
    const me = await env.api.me(token);
    if (!me) {
      // 憑證過期或這台裝置被登出了
      await clearSession(env);
      return base;
    }
    await saveSession(env, { token, account: me.account }, !!shared);
    return { ...base, token, account: me.account, ...(shared ? { shared } : {}) };
  } catch {
    // 連不上伺服器：顯示上次的登入資料，只能看、不能修改
    return { ...base, token, account: saved.account, offline: true, ...(shared ? { shared } : {}) };
  }
}

export async function signOut(env: AuthEnv, state: AuthState): Promise<void> {
  if (state.token) await env.api.logout(state.token).catch(() => undefined);
  await clearSession(env);
}

/** 全部裝置都登出：包含這台，所以之後要重新登入 */
export async function signOutEverywhere(env: AuthEnv, state: AuthState): Promise<void> {
  if (state.token) await env.api.signOutAll(state.token);
  await clearSession(env);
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
  async signOutDevice(token, deviceId) {
    const r = await call('/api/auth/devices/signout', { method: 'POST', body: JSON.stringify({ deviceId }) }, token);
    if (r.status !== 200) throw new Error(r.body.error ?? `HTTP ${r.status}`);
  },
  async signOutAll(token) {
    const r = await call('/api/auth/devices/signout-all', { method: 'POST' }, token);
    if (r.status !== 200) throw new Error(r.body.error ?? `HTTP ${r.status}`);
  },
  async renameDevice(token, deviceId, label) {
    const r = await call('/api/auth/devices/rename', { method: 'POST', body: JSON.stringify({ deviceId, label }) }, token);
    if (r.status !== 200) throw new Error(r.body.error ?? `HTTP ${r.status}`);
  },
  async setPrefs(token, prefs) {
    const r = await call('/api/auth/prefs', { method: 'POST', body: JSON.stringify(prefs) }, token);
    if (r.status !== 200) throw new Error(r.body.error ?? `HTTP ${r.status}`);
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
      get search() {
        return location.search;
      },
      get hash() {
        return location.hash;
      },
      assign: (url) => location.assign(url),
    },
    replaceUrl: (path) => history.replaceState(null, '', path),
    now: () => Date.now(),
    randomId: () => crypto.randomUUID(),
    deviceLabel: () => describeDevice(navigator.userAgent),
  };
}
