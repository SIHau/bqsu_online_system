import { useMemo } from 'react';
import type { AmendChange, AmendDraft, LoginConfig, Policy, Roles, SetupHolder, SiteRecordType, SiteSettings } from '@bqsu/core';
import { signChange } from '../auth';
import type { AuthState } from '../auth';
import { useShell } from '../shell/ShellContext';

/**
 * 中央管理的網頁端：治理紀錄（/api/gov）、網站設定（/api/site）、登入名單（/api/auth/accounts）。
 * 畫面上的按鈕只依伺服器回的 can 顯示；伺服器收到時會再檢查一次。每個修改都附這台裝置的簽章。
 */

export interface HolderView {
  office: string;
  name?: string;
  email?: string;
  until?: string;
}

export interface GovView {
  status: 'none' | 'pending' | 'active';
  epoch: number;
  policy?: Policy;
  holders: HolderView[];
  endorsers: HolderView[];
  awaiting: HolderView[];
  confirmed: Array<HolderView & { at: string }>;
  initiator?: { name?: string; email?: string };
  startedAt?: string;
  expiresAt?: string;
  activeAt?: string;
  testing: { until: string; active: boolean } | null;
  login?: LoginConfig;
  history: Array<{ epoch: number; startedAt: string; endedAt: string; outcome: 'rejected' | 'expired' | 'reset'; by?: { name?: string }; reason?: string; wasActive: boolean }>;
  personnel?: {
    tenures: TenureView[];
    pending: PendingView[];
    closed: ClosedView[];
    /** 議事名冊帶進來的人：機關 id → 名冊 */
    rosters?: Record<string, { office: string; at: string; members: PersonView[] }>;
  };
  amend?: { pending: AmendPendingView | null; done: AmendDoneView[]; closed: Array<{ n: number; outcome: 'rejected' | 'withdrawn'; at: string; by: PersonView; reason?: string }> };
  /** 測試階段結束後的停用：7 天內已經同意的人 */
  resetVotes?: Array<{ office: string; at: string; name?: string; reason?: string }>;
}

export interface PersonView {
  name?: string;
  email?: string;
}

/** 一段任期（沒登入看不到 email） */
export interface TenureView {
  id: string;
  office: string;
  email?: string;
  name?: string;
  from: string;
  until?: string;
  basis?: string;
  proxy?: boolean;
  ended?: { at: string; reason: string; n?: number };
  /** 在任（含看守）或還沒就職 */
  current: boolean;
  /** 從議事名冊帶進來的（沒有任期，從名冊拿掉就卸任；不能用免職） */
  roster?: boolean;
}

export interface PendingView {
  n: number;
  type: 'gov.appoint' | 'gov.dismiss';
  stage: 'countersign' | 'consent';
  office: string;
  organ: string;
  email?: string;
  name?: string;
  until?: string;
  start?: string;
  basis?: string;
  reason?: string;
  proxy?: boolean;
  by: PersonView;
  at: string;
}

export interface ClosedView {
  n: number;
  outcome: 'denied' | 'withdrawn' | 'rejected' | 'abolished';
  at: string;
  by: PersonView;
  reason?: string;
}

export interface AmendPendingView {
  n: number;
  draft: AmendDraft;
  changes: AmendChange[];
  basis: string;
  note?: string;
  need: string[];
  signed: Array<{ organ: string; by: PersonView; at: string }>;
  by: PersonView;
  at: string;
}

export interface AmendDoneView {
  n: number;
  at: string;
  changes: AmendChange[];
  basis: string;
  note?: string;
  by: PersonView;
}

/** 伺服器算好的「我能做哪些任免」 */
export interface MyPersonnel {
  appoint: Array<{ office: string; proxy: boolean; endorse: boolean }>;
  dismiss: Array<{ office: string; proxy: boolean; endorse: boolean }>;
  consent: number[];
  countersign: number[];
  withdraw: number[];
  resign: string[];
  rename: string[];
}

export interface GovMe {
  roles: Roles;
  setupAdmin: boolean;
  toConfirm: boolean;
  can: { start: boolean; confirm: boolean; reject: boolean; reset: boolean; testing: boolean; adoptLogin: boolean };
  loginMismatch: boolean;
  personnel?: MyPersonnel | null;
  amend?: { edit: { endorse: boolean } | null; countersign: boolean; withdraw: boolean } | null;
}

export interface GovLogEntry {
  n: number;
  type: string;
  name?: string;
  email?: string;
  at: string;
  body: Record<string, unknown>;
  entry?: { deviceLabel: string; deviceId: string };
}

export interface AccountRow {
  actor: string;
  email?: string;
  name?: string;
  kind: 'student' | 'organ';
  studentId?: string;
  grade?: string;
  firstSeen: string;
  lastSeen: string;
  devices: number;
}

export interface SiteChange {
  n: number;
  type: SiteRecordType;
  name?: string;
  email?: string;
  deviceLabel: string;
  at: string;
  body: Record<string, unknown>;
}

export interface BackupFile {
  format: 'bqsu.backup';
  v: number;
  at: string;
  digest: string;
  [k: string]: unknown;
}

export interface BackupSummary {
  at: string;
  by: { name?: string; email?: string };
  version?: { sha?: string };
  govStatus: 'none' | 'pending' | 'active';
  govRecords: number;
  siteChanges: number;
  sittings: number;
  signatures: number;
}

export interface BackupLogItem {
  n: number;
  type: 'backup.export' | 'backup.restore';
  name?: string;
  email?: string;
  deviceLabel: string;
  at: string;
  backupAt?: string;
  digest?: string;
}

export class AdminError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function adminApi(auth: AuthState | undefined, f: typeof fetch = (...a) => fetch(...a)) {
  async function call<T>(path: string, change?: { type: string; body: unknown }): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (auth?.token) headers.authorization = `Bearer ${auth.token}`;
    let init: RequestInit = { headers };
    if (change) {
      if (!auth?.token) throw new AdminError('請先登入', 401);
      if (auth.offline) throw new AdminError('目前連不上伺服器，不能修改', 0);
      init = { method: 'POST', headers, body: JSON.stringify({ action: signChange(auth, change.type, change.body, Date.now()) }) };
    }
    let res: Response;
    try {
      res = await f(path, init);
    } catch {
      throw new AdminError('連不上伺服器，請稍後再試', 0);
    }
    const body = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new AdminError(body.error ?? `伺服器回應 ${res.status}`, res.status);
    return body;
  }
  const signed = (type: string, body: unknown) => {
    if (!auth?.token) throw new AdminError('請先登入', 401);
    if (auth.offline) throw new AdminError('目前連不上伺服器，不能修改', 0);
    return signChange(auth, type, body, Date.now());
  };
  /** 送出自己組的內容（備份檔放在簽章外面，簽章只簽雜湊） */
  async function post<T>(path: string, payload: unknown): Promise<T> {
    let res: Response;
    try {
      res = await f(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth?.token ? { authorization: `Bearer ${auth.token}` } : {}) }, body: JSON.stringify(payload) });
    } catch {
      throw new AdminError('連不上伺服器，請稍後再試', 0);
    }
    const body = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new AdminError(body.error ?? `伺服器回應 ${res.status}`, res.status);
    return body;
  }
  return {
    gov: async () => (await call<{ gov: GovView }>('/api/gov')).gov,
    me: () => call<GovMe>('/api/gov/me'),
    log: async () => (await call<{ log: GovLogEntry[] }>('/api/gov/log')).log,
    template: async () => (await call<{ policy: Policy }>('/api/gov/template')).policy,
    act: (type: string, body: Record<string, unknown>) => call<{ gov: GovView; me: GovMe }>('/api/gov/act', { type, body }),
    start: (policy: Policy, holders: SetupHolder[]) => call<{ gov: GovView; me: GovMe }>('/api/gov/act', { type: 'gov.setup.start', body: { policy, holders } }),
    siteMe: async () => (await call<{ canManage: boolean }>('/api/site/me')).canManage,
    siteAct: async (type: SiteRecordType, body: Record<string, unknown>) => (await call<{ settings: SiteSettings }>('/api/site/act', { type, body })).settings,
    siteLog: async () => (await call<{ log: SiteChange[] }>('/api/site/log')).log,
    backupExport: async () => (await call<{ backup: BackupFile }>('/api/backup/export', { type: 'backup.export', body: {} })).backup,
    backupCheck: async (backup: unknown) => (await post<{ summary: BackupSummary }>('/api/backup/check', { backup })).summary,
    backupRestore: async (backup: BackupFile) =>
      (await post<{ summary: BackupSummary }>('/api/backup/restore', { action: signed('backup.restore', { digest: backup.digest, at: backup.at }), backup })).summary,
    backupLog: async () => (await call<{ log: BackupLogItem[] }>('/api/backup/log')).log,
    accounts: (all: boolean) => call<{ accounts: AccountRow[]; hidden: number; canExport: boolean }>(`/api/auth/accounts${all ? '?all=1' : ''}`),
    /** 匯出 CSV：帶登入憑證下載，存成檔案 */
    accountsCsv: async (all: boolean): Promise<Blob> => {
      const res = await f(`/api/auth/accounts.csv${all ? '?all=1' : ''}`, { headers: auth?.token ? { authorization: `Bearer ${auth.token}` } : {} });
      if (!res.ok) throw new AdminError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `伺服器回應 ${res.status}`, res.status);
      return res.blob();
    },
  };
}

export type AdminApi = ReturnType<typeof adminApi>;

export function useAdminApi(): AdminApi {
  const { auth } = useShell();
  return useMemo(() => adminApi(auth), [auth]);
}

/** 時間顯示成台灣慣用的格式（使用者裝置的時區） */
export const when = (iso: string | undefined) =>
  iso ? new Date(iso).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
export const day = (iso: string | undefined) => (iso ? new Date(iso).toLocaleDateString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit' }) : '');
/** <input type="date"> 的值 ↔ 當天結束（使用者的時區） */
export const dateValue = (iso: string | undefined) => (iso ? new Date(iso).toLocaleDateString('sv') : '');
export const endOfDay = (date: string) => new Date(`${date}T23:59:59`).toISOString();
