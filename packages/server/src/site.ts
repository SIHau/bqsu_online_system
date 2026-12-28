import { DEFAULT_SITE, FEATURES, SITE_RECORD_TYPES, applySite, normEmail, siteProblem } from '@bqsu/core';
import type { Roles, SignedAction, SiteRecordType, SiteSettings } from '@bqsu/core';
import type { Store } from './auth';
import type { Me } from './council';
import { json } from './http';
import { checkAction, logEntry } from './log';
import type { LogEntry } from './log';

/**
 * 網站設定 API（/api/site/*）：網站標題、開放功能、學號格式。和治理紀錄放在同一個實例，才能直接算職位。
 * 網站啟用後只有管理員與測試人員能改；還沒啟用時是部署設定指定、可以發起啟用的帳號。每次修改都附裝置簽章寫進紀錄。
 */

export interface SiteDeps {
  store: Store;
  whoami(req: Request): Promise<Me | null>;
  roles(email: string | undefined): Promise<Roles>;
  /** 部署設定 SETUP_ADMINS */
  initiators: string[];
  /** 部署的版本（GitHub commit 與部署時間），系統狀態顯示用 */
  version?: { sha?: string; at?: string };
  now(): number;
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

const K = { settings: 'site:settings', count: 'site:n', entry: (n: number) => `site:entry:${String(n).padStart(6, '0')}` };

export const readSite = async (store: Store): Promise<SiteSettings> => ({ ...DEFAULT_SITE, ...((await store.get<SiteSettings>(K.settings)) ?? {}) });

/** 能不能改網站設定 */
export const canManageSite = (roles: Roles, email: string | undefined, initiators: string[]) => (roles.active ? roles.admin || roles.tester : !!email && initiators.includes(normEmail(email)));

export async function handleSite(req: Request, path: string, deps: SiteDeps): Promise<Response | null> {
  if (path !== '/api/site' && !path.startsWith('/api/site/')) return null;
  const { store } = deps;
  const nowMs = deps.now();
  const settings = await readSite(store);

  // 公開：網頁一載入就要知道標題與開放功能
  if (path === '/api/site' && req.method === 'GET') return json({ settings, features: FEATURES, version: deps.version ?? {} });

  const me = await deps.whoami(req);
  if (!me) return json({ error: '尚未登入' }, 401);
  const can = canManageSite(await deps.roles(me.account.email), me.account.email, deps.initiators);

  if (path === '/api/site/me' && req.method === 'GET') return json({ canManage: can });

  if (path === '/api/site/log' && req.method === 'GET') {
    if (!can) return json({ error: '只有管理員與測試人員可以看網站設定的修改紀錄' }, 403);
    const count = (await store.get<number>(K.count)) ?? 0;
    const log: SiteChange[] = [];
    for (let n = count; n >= 1 && log.length < 100; n--) {
      const e = await store.get<LogEntry>(K.entry(n));
      if (e) log.push({ n, type: e.type as SiteRecordType, name: e.name, email: e.email, deviceLabel: e.deviceLabel, at: e.at, body: e.body as Record<string, unknown> });
    }
    return json({ log });
  }

  if (path === '/api/site/act' && req.method === 'POST') {
    if (!can) return json({ error: '只有管理員與測試人員可以改網站設定' }, 403);
    const b = (await req.json().catch(() => null)) as { action?: Partial<SignedAction> } | null;
    const type = b?.action?.type as SiteRecordType;
    if (!SITE_RECORD_TYPES.includes(type)) return json({ error: '不認得的動作' }, 400);
    const a = checkAction(me, b?.action, type, nowMs);
    if (!a.ok) return json({ error: a.problem }, 400);
    const body = (a.action.body && typeof a.action.body === 'object' ? a.action.body : {}) as Record<string, unknown>;
    const problem = siteProblem(type, body);
    if (problem) return json({ error: problem }, 400);
    const next = applySite(settings, type, body);
    const n = ((await store.get<number>(K.count)) ?? 0) + 1;
    await store.put(K.settings, next);
    await store.put(K.entry(n), logEntry(me, a.action, nowMs));
    await store.put(K.count, n);
    return json({ settings: next });
  }

  return json({ error: '找不到' }, 404);
}
