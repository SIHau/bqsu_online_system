import type { GoogleConfig, IdentityTrust } from '@bqsu/core';
import { authenticate, login, signOut, signOutDevice } from './auth';
import type { Store } from './auth';

/** 登入相關的 API。只處理 /api/auth/*，其他回 null 交給下一個模組 */
export interface AuthDeps {
  store: Store;
  config: GoogleConfig | undefined;
  /** force：遇到不認得的金鑰時向 Google 重新取得 */
  trust(force: boolean): Promise<IdentityTrust>;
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
    const input = { idToken: b.idToken, deviceId: String(b.deviceId ?? ''), deviceLabel: String(b.deviceLabel ?? '') };
    let r = await login(store, input, config, await deps.trust(false), deps.now());
    if (!r.ok && r.unknownKey) r = await login(store, input, config, await deps.trust(true), deps.now());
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
    // 這一輪只能登出自己的裝置；管理的人替別人登出，等權限（帳本）搬過來再加
    const b = await body(req);
    const deviceId = typeof b?.deviceId === 'string' ? b.deviceId : '';
    return (await signOutDevice(store, me.account.actor, deviceId, deps.now())) ? json({ ok: true }) : json({ error: '找不到這台裝置' }, 404);
  }

  return json({ error: '找不到' }, 404);
}
