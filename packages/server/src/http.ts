import type { GoogleConfig, IdentityTrust } from '@bqsu/core';
import { accountOf, accountsCsv, authenticate, listAccounts, login, renameDevice, setPrefs, signOut, signOutAllDevices, signOutDevice } from './auth';
import type { Account, LoginRules, Store } from './auth';

/** 登入相關的 API。只處理 /api/auth/*，其他回 null 交給下一個模組 */
export interface AuthDeps {
  store: Store;
  config: GoogleConfig | undefined;
  /** force：遇到不認得的金鑰時向 Google 重新取得 */
  trust(force: boolean): Promise<IdentityTrust>;
  /** 學號格式與登記的機關帳號，來自網站設定 */
  rules(): Promise<LoginRules>;
  /** 是不是管理員（能替別人登出裝置）；職位搬過來前一律不是 */
  isAdmin?(account: Account): Promise<boolean>;
  /** 登入名單：誰看得到（發文、任免、職務設定的權限）、誰能匯出（任免、管理員） */
  accountAccess?(account: Account): Promise<{ view: boolean; export: boolean }>;
  now(): number;
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/** 登入憑證放在 Authorization: Bearer，不用 cookie，別的網站無法替使用者送出請求 */
export const bearer = (req: Request) => /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1] ?? null;

async function body(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json();
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function handleAuth(req: Request, path: string, deps: AuthDeps): Promise<Response | null> {
  if (!path.startsWith('/api/auth/')) return null;
  const { store, config } = deps;

  if (path === '/api/auth/config' && req.method === 'GET') {
    // 網頁和伺服器用同一組 Google 設定
    return json({ google: config ? { clientId: config.clientIds[0], hostedDomains: config.hostedDomains } : null });
  }

  if (path === '/api/auth/login' && req.method === 'POST') {
    const b = await body(req);
    if (!b || typeof b.idToken !== 'string') return json({ error: '格式不正確' }, 400);
    const input = { idToken: b.idToken, deviceId: String(b.deviceId ?? ''), deviceLabel: String(b.deviceLabel ?? ''), shared: b.shared === true };
    const rules = await deps.rules();
    let r = await login(store, input, config, rules, await deps.trust(false), deps.now());
    if (!r.ok && r.unknownKey) r = await login(store, input, config, rules, await deps.trust(true), deps.now());
    if (!r.ok) return json({ error: r.problem }, r.status);
    return json({ token: r.token, account: r.account, device: r.device, newDevice: r.newDevice });
  }

  const me = await authenticate(store, bearer(req), deps.now());

  if (path === '/api/auth/me' && req.method === 'GET') {
    return me ? json(me) : json({ error: '尚未登入' }, 401);
  }
  if (!me) return json({ error: '尚未登入' }, 401);

  if (path === '/api/auth/logout' && req.method === 'POST') {
    await signOut(store, bearer(req)!);
    return json({ ok: true });
  }

  if (path === '/api/auth/devices/signout' && req.method === 'POST') {
    const b = await body(req);
    const deviceId = typeof b?.deviceId === 'string' ? b.deviceId : '';
    // 替別人登出（例：同學說帳號被盜）只有管理員可以；之後會寫進紀錄
    const actor = typeof b?.actor === 'string' && b.actor !== me.account.actor ? b.actor : me.account.actor;
    if (actor !== me.account.actor && !(await deps.isAdmin?.(me.account))) return json({ error: '只有管理員可以替別人登出裝置' }, 403);
    return (await signOutDevice(store, actor, deviceId, deps.now())) ? json({ ok: true }) : json({ error: '找不到這台裝置' }, 404);
  }

  if (path === '/api/auth/devices/signout-all' && req.method === 'POST') {
    await signOutAllDevices(store, me.account.actor, deps.now());
    return json({ ok: true });
  }

  if (path === '/api/auth/devices/rename' && req.method === 'POST') {
    const b = await body(req);
    const device = await renameDevice(store, me.account.actor, typeof b?.deviceId === 'string' ? b.deviceId : '', b?.label);
    return device ? json({ device }) : json({ error: '找不到這台裝置' }, 404);
  }

  if (path === '/api/auth/prefs' && req.method === 'POST') {
    const prefs = await setPrefs(store, me.account.actor, await body(req));
    return prefs ? json({ prefs }) : json({ error: '找不到帳號' }, 404);
  }

  if ((path === '/api/auth/accounts' || path === '/api/auth/accounts.csv') && req.method === 'GET') {
    const access = (await deps.accountAccess?.(me.account)) ?? { view: false, export: false };
    const csv = path.endsWith('.csv');
    if (csv ? !access.export : !access.view) return json({ error: csv ? '只有能任免的人與管理員可以匯出登入名單' : '你沒有查看登入名單的權限' }, 403);
    const all = new URL(req.url).searchParams.get('all') === '1';
    const r = await listAccounts(store, deps.now(), all);
    if (!csv) return json({ ...r, canExport: access.export });
    return new Response(accountsCsv(r.accounts), {
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="accounts.csv"', 'cache-control': 'no-store' },
    });
  }

  if (path === '/api/auth/accounts/devices' && req.method === 'GET') {
    // 管理員查某個帳號的裝置，用來替他登出
    if (!(await deps.isAdmin?.(me.account))) return json({ error: '只有管理員可以查看' }, 403);
    const a = await accountOf(store, new URL(req.url).searchParams.get('actor') ?? '');
    return a ? json({ account: a }) : json({ error: '找不到這個帳號' }, 404);
  }

  return json({ error: '找不到' }, 404);
}
