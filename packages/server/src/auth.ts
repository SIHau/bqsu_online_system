import { studentOf, toBase64Url, utf8ToBytes, verifyLogin } from '@bqsu/core';
import type { GoogleConfig, IdentityTrust, StudentFormat } from '@bqsu/core';

/**
 * 登入與裝置紀錄。身分只看學校 Google 登入：伺服器驗過 id_token 就發一張登入憑證，
 * 之後的動作憑這張憑證算數。裝置不參與驗證，只用來記錄「哪個帳號、從哪台裝置、什麼時候」，
 * 讓本人與管理的人看得出帳號有沒有被盜用，並能把某台裝置登出。
 *
 * 能登入的只有兩種帳號：符合學號格式的學校帳號（學生），以及登記過的機關帳號。老師、行政或其他帳號一律不收。
 */

/** Durable Object storage 的子集；測試時用記憶體版本 */
export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  /** 依前綴列出（登入名單用）；Durable Object storage 的 list({ prefix }) */
  list?<T>(prefix: string): Promise<Map<string, T>>;
}

/** 登入憑證有效 30 天；用到時延長 */
export const SESSION_DAYS = 30;
/** 公用電腦：只維持到關掉分頁（網頁不把憑證存在裝置上）；伺服器這邊最多 12 小時、不延長 */
export const SHARED_SESSION_HOURS = 12;
/** 每個帳號保留最近 20 台裝置；超過一年沒用的自動刪除 */
export const MAX_DEVICES = 20;
export const DEVICE_KEEP_DAYS = 365;
const DAY = 86_400_000;
const HOUR = 3_600_000;

export interface Device {
  /** 網頁第一次開啟時產生、存在那台裝置的 id */
  id: string;
  /** 顯示用，例：Chrome · Windows */
  label: string;
  firstSeen: string;
  lastSeen: string;
  /** 被登出（本人或管理員按的）；之後用這台裝置要重新登入 */
  signedOutAt?: string;
  /** 本人改過名稱（例：家裡電腦），之後登入不再用瀏覽器資訊覆蓋 */
  labelEdited?: boolean;
  /** 最近一次登入時勾了「這是公用電腦」 */
  shared?: boolean;
}

/** student：符合學號格式的學校帳號；organ：登記的機關帳號 */
export type AccountKind = 'student' | 'organ';

export interface Account {
  /** person:google:<sub> */
  actor: string;
  email?: string;
  name?: string;
  kind: AccountKind;
  /** 學生帳號：學號與依網站設定算出的年級（每次登入重算，學年換規則後自動更新） */
  studentId?: string;
  grade?: string;
  firstSeen: string;
  lastSeen: string;
  devices: Device[];
  /** 個人設定：主選單自訂的順序（頁面代號） */
  prefs?: Prefs;
}

export interface Prefs {
  nav?: string[];
}

/** 登入時用的規則，來自網站設定 */
export interface LoginRules {
  studentFormat: StudentFormat;
  /** 登記的機關帳號 email（小寫） */
  organAccounts: string[];
}

interface Session {
  actor: string;
  deviceId: string;
  createdAt: string;
  expiresAt: string;
  shared?: boolean;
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
  /** 這是公用電腦 */
  shared?: boolean;
}

export type LoginResult =
  | { ok: true; token: string; account: Account; device: Device; newDevice: boolean }
  | { ok: false; status: number; problem: string; unknownKey?: boolean };

/**
 * 用 Google 交回的 id_token 換一張登入憑證。id_token 的 nonce 綁這台裝置的 id，
 * 別台裝置撿到也換不到（verifyLogin 檢查）。
 */
export async function login(
  store: Store,
  input: LoginInput,
  config: GoogleConfig | undefined,
  rules: LoginRules,
  trust: IdentityTrust,
  nowMs: number,
): Promise<LoginResult> {
  if (!validDeviceId(input.deviceId)) return { ok: false, status: 400, problem: '缺少裝置代碼' };
  const organAccounts = rules.organAccounts.map((e) => e.toLowerCase());
  const r = verifyLogin(input.idToken, input.deviceId, config && { ...config, accounts: organAccounts }, trust, nowMs);
  if (!r.ok) return { ok: false, status: 401, problem: r.problem, unknownKey: r.unknownKey };
  const { actor, name } = r.account;
  const email = r.account.email?.toLowerCase();
  const organ = !!email && organAccounts.includes(email);
  const student = organ ? null : studentOf(email, rules.studentFormat);
  if (!organ && !student) return { ok: false, status: 403, problem: `只有學生的學校帳號和登記過的機關帳號可以登入（目前是 ${email ?? '未知的帳號'}）` };

  const now = new Date(nowMs).toISOString();
  const old = await store.get<Account>(acctKey(actor));
  const label = cleanLabel(input.deviceLabel);
  const known = old?.devices.find((d) => d.id === input.deviceId);
  // 本人改過名稱就保留，否則跟著瀏覽器資訊更新
  const device: Device = known
    ? { ...known, label: known.labelEdited ? known.label : label, lastSeen: now, signedOutAt: undefined, shared: !!input.shared }
    : { id: input.deviceId, label, firstSeen: now, lastSeen: now, shared: !!input.shared };
  const account: Account = {
    actor,
    email,
    name,
    kind: organ ? 'organ' : 'student',
    ...(student ? { studentId: student.studentId, grade: student.grade } : {}),
    firstSeen: old?.firstSeen ?? now,
    lastSeen: now,
    ...(old?.prefs ? { prefs: old.prefs } : {}),
    devices: [device, ...(old?.devices ?? []).filter((d) => d.id !== device.id)],
  };
  await pruneDevices(store, account, nowMs);
  await store.put(acctKey(actor), account);
  const token = newToken();
  const hash = await hashToken(token);
  const expiresAt = new Date(nowMs + (input.shared ? SHARED_SESSION_HOURS * HOUR : SESSION_DAYS * DAY)).toISOString();
  await store.put(sessKey(hash), { actor, deviceId: device.id, createdAt: now, expiresAt, ...(input.shared ? { shared: true } : {}) } satisfies Session);
  const list = (await store.get<string[]>(devSessKey(actor, device.id))) ?? [];
  await store.put(devSessKey(actor, device.id), [...list, hash]);
  // 這個帳號以前登入過、但沒看過這台裝置：畫面提醒本人確認是不是自己
  return { ok: true, token, account, device, newDevice: !!old && !known };
}

/** 只留最近 MAX_DEVICES 台、刪掉一年以上沒用的；被刪的裝置登入憑證一起失效 */
async function pruneDevices(store: Store, account: Account, nowMs: number): Promise<void> {
  const sorted = [...account.devices].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  const keep = sorted.filter((d, i) => i < MAX_DEVICES && nowMs - Date.parse(d.lastSeen) <= DEVICE_KEEP_DAYS * DAY);
  for (const d of account.devices) if (!keep.includes(d)) await dropSessions(store, account.actor, d.id);
  account.devices = account.devices.filter((d) => keep.includes(d));
}

async function dropSessions(store: Store, actor: string, deviceId: string): Promise<void> {
  for (const h of (await store.get<string[]>(devSessKey(actor, deviceId))) ?? []) await store.delete(sessKey(h));
  await store.delete(devSessKey(actor, deviceId));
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
    // 公用電腦的憑證不延長
    if (!s.shared) await store.put(sessKey(hash), { ...s, expiresAt: new Date(nowMs + SESSION_DAYS * DAY).toISOString() });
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
  await dropSessions(store, actor, deviceId);
  return true;
}

/** 「全部裝置都登出」：包含現在這台 */
export async function signOutAllDevices(store: Store, actor: string, nowMs: number): Promise<boolean> {
  const account = await store.get<Account>(acctKey(actor));
  if (!account) return false;
  const at = new Date(nowMs).toISOString();
  for (const d of account.devices) {
    d.signedOutAt ??= at;
    await dropSessions(store, actor, d.id);
  }
  await store.put(acctKey(actor), account);
  return true;
}

/** 本人改裝置名稱，只影響顯示 */
export async function renameDevice(store: Store, actor: string, deviceId: string, label: unknown): Promise<Device | null> {
  const account = await store.get<Account>(acctKey(actor));
  const device = account?.devices.find((d) => d.id === deviceId);
  if (!account || !device) return null;
  device.label = cleanLabel(label);
  device.labelEdited = true;
  await store.put(acctKey(actor), account);
  return device;
}

/** 存個人設定；只收認得的欄位 */
export async function setPrefs(store: Store, actor: string, input: unknown): Promise<Prefs | null> {
  const account = await store.get<Account>(acctKey(actor));
  if (!account) return null;
  const nav = (input as Prefs | null)?.nav;
  const prefs: Prefs = { ...account.prefs };
  if (Array.isArray(nav)) prefs.nav = [...new Set(nav.filter((x): x is string => typeof x === 'string' && /^[a-z][a-z0-9-]{0,30}$/.test(x)))].slice(0, 10);
  account.prefs = prefs;
  await store.put(acctKey(actor), account);
  return prefs;
}

/** 管理員替別人登出裝置時用：依帳號找 */
export const accountOf = (store: Store, actor: string) => store.get<Account>(acctKey(actor));

/** 只登出這一張憑證（按「登出」） */
export async function signOut(store: Store, token: string): Promise<void> {
  await store.delete(sessKey(await hashToken(token)));
}

/** 登入名單的一列：不含裝置細節 */
export interface AccountRow {
  actor: string;
  email?: string;
  name?: string;
  kind: AccountKind;
  studentId?: string;
  grade?: string;
  firstSeen: string;
  lastSeen: string;
  /** 還沒登出的裝置數 */
  devices: number;
}

/** 超過一學年沒登入的帳號預設不列出（不刪除，使用者 2026-12-28） */
export const ACCOUNT_HIDE_DAYS = 365;

export async function listAccounts(store: Store, nowMs: number, all: boolean): Promise<{ accounts: AccountRow[]; hidden: number }> {
  if (!store.list) return { accounts: [], hidden: 0 };
  const rows = [...(await store.list<Account>('acct:')).values()].map(
    (a): AccountRow => ({
      actor: a.actor,
      ...(a.email ? { email: a.email } : {}),
      ...(a.name ? { name: a.name } : {}),
      kind: a.kind,
      ...(a.studentId ? { studentId: a.studentId } : {}),
      ...(a.grade ? { grade: a.grade } : {}),
      firstSeen: a.firstSeen,
      lastSeen: a.lastSeen,
      devices: a.devices.filter((d) => !d.signedOutAt).length,
    }),
  );
  const cutoff = nowMs - ACCOUNT_HIDE_DAYS * DAY;
  const shown = all ? rows : rows.filter((r) => Date.parse(r.lastSeen) >= cutoff);
  shown.sort((x, y) => y.lastSeen.localeCompare(x.lastSeen));
  return { accounts: shown, hidden: rows.length - shown.length };
}

const csvCell = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v);
  // 開頭是 = + - @ 的儲存格，試算表會當成公式執行
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function accountsCsv(rows: AccountRow[]): string {
  const head = ['姓名', 'email', '帳號類型', '學號', '年級', '第一次登入', '最近登入', '裝置數'];
  const lines = rows.map((r) => [r.name, r.email, r.kind === 'organ' ? '機關帳號' : '學生', r.studentId, r.grade, r.firstSeen, r.lastSeen, r.devices].map(csvCell).join(','));
  // 開頭加 BOM，Excel 才認得中文
  return `\uFEFF${[head.join(','), ...lines].join('\r\n')}\r\n`;
}
