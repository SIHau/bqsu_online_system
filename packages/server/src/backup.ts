import { canonicalize, deriveGov, sha256Id, utf8ToBytes } from '@bqsu/core';
import type { GovRecord, Roles, SignedAction } from '@bqsu/core';
import type { Store } from './auth';
import type { Me } from './council';
import { json } from './http';
import { checkAction, logEntry, verifyLogEntry } from './log';
import type { LogEntry } from './log';
import { canManageSite } from './site';

/**
 * 整站備份（/api/backup/*）：手動下載、手動還原，沒有定期自動備份（使用者 2026-12-28）。
 * 只有管理員與測試人員（網站還沒啟用時是部署設定指定的帳號）可以做；下載與還原都附裝置簽章寫進備份紀錄。
 *
 * 備份的內容：治理紀錄、網站設定、議事資料，連同每筆修改的裝置簽章。
 * 不備份：登入帳號與裝置（使用者 2026-12-28）、選舉（在另一個網站）。
 * 還原前先檢查：格式、內容的雜湊、每筆裝置簽章都要對得上，有一項不對就整份不收。備份紀錄本身不會被還原蓋掉。
 */

export const BACKUP_FORMAT = 'bqsu.backup';
export const BACKUP_VERSION = 1;

export interface BackupStores {
  gov: Record<string, unknown>;
  council: Record<string, unknown>;
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  v: number;
  at: string;
  by: { name?: string; email?: string };
  version?: { sha?: string; at?: string };
  stores: BackupStores;
  /** canonicalize(stores) 的 SHA-256 */
  digest: string;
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

/** 每個實例裡備份的 key（其他的，例：備份紀錄本身，不備份也不會被還原蓋掉） */
const PREFIXES: Record<keyof BackupStores, string[]> = { gov: ['gov:', 'site:'], council: ['council:'] };
const inScope = (store: keyof BackupStores, key: string) => PREFIXES[store].some((p) => key.startsWith(p));

export async function dumpStore(store: Store, which: keyof BackupStores): Promise<Record<string, unknown>> {
  if (!store.list) throw new Error('這個儲存空間不能列出資料');
  const out: Record<string, unknown> = {};
  for (const [k, v] of await store.list<unknown>('')) if (inScope(which, k)) out[k] = v;
  return out;
}

/** 換成備份的內容：備份裡沒有的 key 刪掉（範圍外的不動） */
export async function replaceStore(store: Store, which: keyof BackupStores, data: Record<string, unknown>): Promise<void> {
  for (const k of Object.keys(await dumpStore(store, which))) if (!(k in data)) await store.delete(k);
  for (const [k, v] of Object.entries(data)) await store.put(k, v);
}

export const backupDigest = (stores: BackupStores) => sha256Id(utf8ToBytes(canonicalize(stores)));

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isEntry = (x: unknown): x is LogEntry => isObj(x) && isObj(x.action) && typeof x.deviceId === 'string';

/** 還原前的檢查；沒問題時回傳內容摘要 */
export function checkBackup(b: unknown, nowMs: number): { ok: true; summary: BackupSummary } | { ok: false; problem: string } {
  if (!isObj(b) || b.format !== BACKUP_FORMAT) return { ok: false, problem: '這不是這個網站的整站備份檔' };
  if (b.v !== BACKUP_VERSION) return { ok: false, problem: `備份檔的版本（${String(b.v)}）不是這個網站能讀的版本` };
  const stores = b.stores as BackupStores;
  if (!isObj(stores) || !isObj(stores.gov) || !isObj(stores.council)) return { ok: false, problem: '備份檔缺少資料' };
  for (const which of ['gov', 'council'] as const) {
    const bad = Object.keys(stores[which]).find((k) => !inScope(which, k));
    if (bad) return { ok: false, problem: `備份檔裡有不認得的資料：${bad}` };
  }
  if (b.digest !== backupDigest(stores)) return { ok: false, problem: '備份檔的內容和雜湊對不上（檔案被改過或不完整）' };

  // 每筆裝置簽章都要對得上
  let signatures = 0;
  const entries: Array<[string, unknown]> = [
    ...Object.entries(stores.gov).filter(([k]) => k.startsWith('gov:entry:') || k.startsWith('site:entry:')),
    ...Object.entries(stores.council)
      .filter(([k]) => k.startsWith('council:log:'))
      .map(([k, v]) => [k, isObj(v) ? v.entry : undefined] as [string, unknown])
      .filter(([, v]) => v !== undefined),
  ];
  for (const [k, e] of entries) {
    if (!isEntry(e) || !verifyLogEntry(e)) return { ok: false, problem: `備份檔裡有對不上的裝置簽章（${k}）` };
    signatures++;
  }

  const count = typeof stores.gov['gov:n'] === 'number' ? (stores.gov['gov:n'] as number) : 0;
  const records: GovRecord[] = [];
  for (let n = 1; n <= count; n++) {
    const r = stores.gov[`gov:rec:${String(n).padStart(6, '0')}`];
    if (!isObj(r)) return { ok: false, problem: `治理紀錄缺了第 ${n} 筆` };
    records.push(r as unknown as GovRecord);
  }
  let govStatus: BackupSummary['govStatus'];
  try {
    govStatus = deriveGov(records, nowMs).status;
  } catch {
    return { ok: false, problem: '治理紀錄讀不出來' };
  }
  return {
    ok: true,
    summary: {
      at: String(b.at),
      by: isObj(b.by) ? (b.by as BackupSummary['by']) : {},
      ...(isObj(b.version) ? { version: { sha: (b.version as { sha?: string }).sha } } : {}),
      govStatus,
      govRecords: records.length,
      siteChanges: typeof stores.gov['site:n'] === 'number' ? (stores.gov['site:n'] as number) : 0,
      sittings: Object.keys(stores.council).filter((k) => k.startsWith('council:sitting:')).length,
      signatures,
    },
  };
}

export interface BackupDeps {
  /** 治理紀錄與網站設定所在的實例；備份紀錄也存在這裡 */
  store: Store;
  council: { dump(): Promise<Record<string, unknown>>; replace(data: Record<string, unknown>): Promise<void> };
  whoami(req: Request): Promise<Me | null>;
  roles(email: string | undefined): Promise<Roles>;
  initiators: string[];
  version?: { sha?: string; at?: string };
  now(): number;
}

export interface BackupLogItem {
  n: number;
  type: 'backup.export' | 'backup.restore';
  name?: string;
  email?: string;
  deviceLabel: string;
  at: string;
  /** 還原時：備份檔的時間與雜湊 */
  backupAt?: string;
  digest?: string;
}

const K = { count: 'backup:n', entry: (n: number) => `backup:entry:${String(n).padStart(6, '0')}` };

async function appendLog(store: Store, e: LogEntry): Promise<void> {
  const n = ((await store.get<number>(K.count)) ?? 0) + 1;
  await store.put(K.entry(n), e);
  await store.put(K.count, n);
}

export async function handleBackup(req: Request, path: string, deps: BackupDeps): Promise<Response | null> {
  if (!path.startsWith('/api/backup/')) return null;
  const { store } = deps;
  const nowMs = deps.now();
  const me = await deps.whoami(req);
  if (!me) return json({ error: '尚未登入' }, 401);
  if (!canManageSite(await deps.roles(me.account.email), me.account.email, deps.initiators)) return json({ error: '只有管理員與測試人員可以做整站備份' }, 403);

  if (path === '/api/backup/log' && req.method === 'GET') {
    const count = (await store.get<number>(K.count)) ?? 0;
    const log: BackupLogItem[] = [];
    for (let n = count; n >= 1 && log.length < 100; n--) {
      const e = await store.get<LogEntry>(K.entry(n));
      if (!e) continue;
      const body = (e.body ?? {}) as { at?: string; digest?: string };
      log.push({ n, type: e.type as BackupLogItem['type'], name: e.name, email: e.email, deviceLabel: e.deviceLabel, at: e.at, ...(body.at ? { backupAt: body.at } : {}), ...(body.digest ? { digest: body.digest } : {}) });
    }
    return json({ log });
  }

  if (req.method !== 'POST') return json({ error: '找不到' }, 404);
  const b = (await req.json().catch(() => null)) as { action?: Partial<SignedAction>; backup?: unknown } | null;

  // 先看看備份檔的內容（不改任何資料）
  if (path === '/api/backup/check') {
    const r = checkBackup(b?.backup, nowMs);
    return r.ok ? json({ summary: r.summary }) : json({ error: r.problem }, 400);
  }

  if (path === '/api/backup/export') {
    const a = checkAction(me, b?.action, 'backup.export', nowMs);
    if (!a.ok) return json({ error: a.problem }, 400);
    const stores: BackupStores = { gov: await dumpStore(store, 'gov'), council: await deps.council.dump() };
    const backup: Backup = {
      format: BACKUP_FORMAT,
      v: BACKUP_VERSION,
      at: new Date(nowMs).toISOString(),
      by: { name: me.account.name, email: me.account.email },
      ...(deps.version?.sha ? { version: deps.version } : {}),
      stores,
      digest: backupDigest(stores),
    };
    await appendLog(store, logEntry(me, { ...a.action }, nowMs));
    return json({ backup });
  }

  if (path === '/api/backup/restore') {
    const a = checkAction(me, b?.action, 'backup.restore', nowMs);
    if (!a.ok) return json({ error: a.problem }, 400);
    const r = checkBackup(b?.backup, nowMs);
    if (!r.ok) return json({ error: r.problem }, 400);
    const backup = b!.backup as Backup;
    // 簽章裡寫的是要還原哪一份，避免換了檔案
    if ((a.action.body as { digest?: string } | undefined)?.digest !== backup.digest) return json({ error: '簽章裡的備份檔和送來的不同' }, 400);
    await deps.council.replace(backup.stores.council);
    await replaceStore(store, 'gov', backup.stores.gov);
    await appendLog(store, logEntry(me, a.action, nowMs));
    return json({ summary: r.summary });
  }

  return json({ error: '找不到' }, 404);
}
