import { toBase64Url, utf8ToBytes, verifyLogin } from '@bqsu/core';
import type { GoogleConfig, IdentityTrust } from '@bqsu/core';

/**
 * 登入與裝置紀錄。身分只看學校 Google 登入：伺服器驗過 id_token 就發一張登入憑證，
 * 之後的動作憑這張憑證算數。裝置不參與驗證，只用來記錄「哪個帳號、從哪台裝置、什麼時候」，
 * 讓本人與管理的人看得出帳號有沒有被盜用，並能把某台裝置登出。
 */

/** Durable Object storage 的子集；測試時用記憶體版本 */
export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
}

/** 登入憑證有效 30 天；用到時延長 */
export const SESSION_DAYS = 30;
const DAY = 86_400_000;

export interface Device {
  /** 網頁第一次開啟時產生、存在那台裝置的 id */
  id: string;
  /** 顯示用，例：Chrome · Windows */
  label: string;
  firstSeen: string;
  lastSeen: string;
  /** 被登出（本人或管理的人按的）；之後用這台裝置要重新登入 */
  signedOutAt?: string;
}

export interface Account {
  /** person:google:<sub> */
  actor: string;
  email?: string;
  name?: string;
  firstSeen: string;
  lastSeen: string;
  devices: Device[];
}

interface Session {
  actor: string;
  deviceId: string;
  createdAt: string;
  expiresAt: string;
}

/** 一個動作要記下的來源 */
export interface Origin {
  actor: string;
  email?: string;
  name?: string;
  deviceId: string;
  deviceLabel: string;
  at: string;
}

const acctKey = (actor: string) => `acct:${actor}`;
const sessKey = (hash: string) => `sess:${hash}`;
const devSessKey = (actor: string, deviceId: string) => `devsess:${actor}:${deviceId}`;
const hashToken = async (token: string) => toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8ToBytes(token))));

function newToken(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return toBase64Url(b);
}

const cleanLabel = (s: unknown) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) : '') || '未知的裝置';
const validDeviceId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_:.-]{8,100}$/.test(s);

export interface LoginInput {
  idToken: string;
  deviceId: string;
  deviceLabel: string;
}

export type LoginResult =
  | { ok: true; token: string; account: Account; device: Device; newDevice: boolean }
  | { ok: false; status: number; problem: string; unknownKey?: boolean };

/**
 * 用 Google 交回的 id_token 換一張登入憑證。id_token 的 nonce 綁這台裝置的 id，
 * 別台裝置撿到也換不到（verifyLogin 檢查）。
 */
export async function login(store: Store, input: LoginInput, config: GoogleConfig | undefined, trust: IdentityTrust, nowMs: number): Promise<LoginResult> {
  if (!validDeviceId(input.deviceId)) return { ok: false, status: 400, problem: '缺少裝置代碼' };
  const r = verifyLogin(input.idToken, input.deviceId, config, trust, nowMs);
  if (!r.ok) return { ok: false, status: 401, problem: r.problem, unknownKey: r.unknownKey };
  const now = new Date(nowMs).toISOString();
  const { actor, email, name } = r.account;
  const old = await store.get<Account>(acctKey(actor));
  const label = cleanLabel(input.deviceLabel);
  const known = old?.devices.find((d) => d.id === input.deviceId);
  const device: Device = known ? { ...known, label, lastSeen: now, signedOutAt: undefined } : { id: input.deviceId, label, firstSeen: now, lastSeen: now };
  const account: Account = {
    actor,
    email: email?.toLowerCase(),
    name,
    firstSeen: old?.firstSeen ?? now,
    lastSeen: now,
    devices: [device, ...(old?.devices ?? []).filter((d) => d.id !== device.id)],
  };
  await store.put(acctKey(actor), account);
  const token = newToken();
  const hash = await hashToken(token);
  await store.put(sessKey(hash), { actor, deviceId: device.id, createdAt: now, expiresAt: new Date(nowMs + SESSION_DAYS * DAY).toISOString() } satisfies Session);
  const list = (await store.get<string[]>(devSessKey(actor, device.id))) ?? [];
  await store.put(devSessKey(actor, device.id), [...list, hash]);
  // 這個帳號以前登入過、但沒看過這台裝置：畫面提醒本人確認是不是自己
  return { ok: true, token, account, device, newDevice: !!old && !known };
}

/** 從登入憑證找出是誰、哪台裝置；過期或被登出回 null。用到時把期限往後延 */
export async function authenticate(store: Store, token: string | null | undefined, nowMs: number): Promise<{ account: Account; device: Device } | null> {
  if (!token) return null;
  const hash = await hashToken(token);
  const s = await store.get<Session>(sessKey(hash));
  if (!s) return null;
  if (Date.parse(s.expiresAt) < nowMs) {
    await store.delete(sessKey(hash));
    return null;
  }
  const account = await store.get<Account>(acctKey(s.actor));
  const device = account?.devices.find((d) => d.id === s.deviceId);
  if (!account || !device || device.signedOutAt) return null;
  const now = new Date(nowMs).toISOString();
  // 每天最多寫一次，避免每個請求都寫入
  if (nowMs - Date.parse(device.lastSeen) > DAY) {
    device.lastSeen = now;
    account.lastSeen = now;
    await store.put(acctKey(account.actor), account);
    await store.put(sessKey(hash), { ...s, expiresAt: new Date(nowMs + SESSION_DAYS * DAY).toISOString() });
  }
  return { account, device };
}

/** 動作紀錄的來源：之後每個模組寫入資料時一起存 */
export const originOf = (a: { account: Account; device: Device }, nowMs: number): Origin => ({
  actor: a.account.actor,
  email: a.account.email,
  name: a.account.name,
  deviceId: a.device.id,
  deviceLabel: a.device.label,
  at: new Date(nowMs).toISOString(),
});

/** 把某台裝置登出：它所有的登入憑證立即失效 */
export async function signOutDevice(store: Store, actor: string, deviceId: string, nowMs: number): Promise<boolean> {
  const account = await store.get<Account>(acctKey(actor));
  const device = account?.devices.find((d) => d.id === deviceId);
  if (!account || !device) return false;
  device.signedOutAt = new Date(nowMs).toISOString();
  await store.put(acctKey(actor), account);
  for (const h of (await store.get<string[]>(devSessKey(actor, deviceId))) ?? []) await store.delete(sessKey(h));
  await store.delete(devSessKey(actor, deviceId));
  return true;
}

/** 只登出這一張憑證（按「登出」） */
export async function signOut(store: Store, token: string): Promise<void> {
  await store.delete(sessKey(await hashToken(token)));
}
