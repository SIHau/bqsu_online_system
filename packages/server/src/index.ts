import { DurableObject } from 'cloudflare:workers';
import { BANQIAO_STUDENT_FORMAT, NO_ROLES, googleKeys, hasPower, normEmail } from '@bqsu/core';
import type { GoogleConfig, LoginConfig, Policy, Roles } from '@bqsu/core';
import { handleAuth, json } from './http';
import { handleCouncil } from './council';
import type { LiveMessage, Me } from './council';
import { handleGov, rolesFor } from './gov';
import template from '../../../templates/banqiao-2026-10.json';
import type { LoginRules } from './auth';

/**
 * 平台 Worker：登入（/api/auth/*）、治理紀錄（/api/gov/*）、議事（/api/council/*）；網頁由 assets 提供。
 */
export interface Env {
  AUTH: DurableObjectNamespace<AuthStore>;
  GOV: DurableObjectNamespace<GovStore>;
  COUNCIL: DurableObjectNamespace<CouncilStore>;
  ASSETS?: Fetcher;
  /** 和網頁同一組：Actions Variables GOOGLE_CLIENT_ID、GOOGLE_HOSTED_DOMAIN */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_HOSTED_DOMAIN?: string;
  /** Actions Variable SETUP_ADMINS：可以發起啟用的學校帳號 email，多個以逗號分隔（系統設計者建置時設定） */
  SETUP_ADMINS?: string;
}

export function googleConfig(env: Pick<Env, 'GOOGLE_CLIENT_ID' | 'GOOGLE_HOSTED_DOMAIN'>): GoogleConfig | undefined {
  const id = env.GOOGLE_CLIENT_ID?.trim();
  if (!id) return undefined;
  const hostedDomains = (env.GOOGLE_HOSTED_DOMAIN ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return { clientIds: [id], hostedDomains };
}

export const setupAdmins = (env: Pick<Env, 'SETUP_ADMINS'>) => (env.SETUP_ADMINS ?? '').split(',').map(normEmail).filter(Boolean);

const loginConfig = (env: Env): LoginConfig | undefined => {
  const g = googleConfig(env);
  return g ? { clientId: g.clientIds[0], hostedDomains: g.hostedDomains } : undefined;
};

/** 用登入憑證問登入模組是誰 */
async function whoami(env: Env, req: Request): Promise<Me | null> {
  const auth = req.headers.get('authorization');
  if (!auth) return null;
  const res = await env.AUTH.get(env.AUTH.idFromName('site')).fetch(new Request('https://auth/api/auth/me', { headers: { authorization: auth } }));
  return res.ok ? ((await res.json()) as Me) : null;
}

/** 問治理紀錄某個帳號現在的職位（同一個 Worker 內部用，不經過公開網址） */
async function rolesOf(env: Env, email: string | undefined): Promise<Roles> {
  if (!email) return NO_ROLES;
  const res = await env.GOV.get(env.GOV.idFromName('site')).fetch(new Request(`https://gov/internal/roles?email=${encodeURIComponent(email)}`));
  return res.ok ? ((await res.json()) as Roles) : NO_ROLES;
}

/** 帳號、登入憑證、裝置紀錄都在同一個實例，登出裝置時能一次讓憑證失效 */
export class AuthStore extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    const storage = this.ctx.storage;
    const res = await handleAuth(req, new URL(req.url).pathname, {
      store: {
        get: (k) => storage.get(k),
        put: (k, v) => storage.put(k, v),
        delete: (k) => storage.delete(k),
      },
      config: googleConfig(this.env),
      trust: async (force) => ({ googleKeys: await googleKeys(force) }),
      // 網站設定（學號格式、機關帳號）由中央管理改；還沒設定時用板中的預設
      rules: async () => ({ studentFormat: BANQIAO_STUDENT_FORMAT, organAccounts: [], ...((await storage.get<Partial<LoginRules>>('settings:login')) ?? {}) }),
      // 管理員（與測試階段的測試人員）可以替別人登出裝置
      isAdmin: async (account) => {
        const r = await rolesOf(this.env, account.email);
        return r.admin || r.tester;
      },
      now: () => Date.now(),
    });
    return res ?? json({ error: '找不到' }, 404);
  }
}

/** 治理紀錄：啟用、確認、退回、停用、測試階段、登入設定（之後的任免也在這裡） */
export class GovStore extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    const storage = this.ctx.storage;
    const store = { get: <T>(k: string) => storage.get<T>(k), put: (k: string, v: unknown) => storage.put(k, v), delete: (k: string) => storage.delete(k) };
    const url = new URL(req.url);
    if (url.pathname === '/internal/roles') return json(await rolesFor(store, url.searchParams.get('email') ?? undefined, Date.now()));
    const res = await handleGov(req, url.pathname, {
      store,
      whoami: (r) => whoami(this.env, r),
      initiators: setupAdmins(this.env),
      login: loginConfig(this.env),
      template: template as unknown as Policy,
      now: () => Date.now(),
    });
    return res ?? json({ error: '找不到' }, 404);
  }
}

/** 開會功能只給學生議會用（使用者 2026-12-26）；其他機關不開放 */
const ORGANS = (template as { organs: Array<{ id: string; name: string }> }).organs.filter((o) => o.id === 'council').map((o) => ({ id: o.id, name: o.name }));

/** 議事資料（每個機關的設定與每場會議）都在同一個實例 */
export class CouncilStore extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // 畫面每隔一陣子送 ping 保持連線；不用叫醒這個實例
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /** 即時通知：每個機關一個房間（GET /api/council/<機關>/live，WebSocket），會議有變動時通知重新讀取 */
  private live(req: Request, organ: string): Response {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json({ error: '要用 WebSocket 連線' }, 426);
    if (!ORGANS.some((o) => o.id === organ)) return json({ error: '找不到這個機關' }, 404);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [organ]);
    return new Response(null, { status: 101, webSocket: client });
  }

  private notify(organ: string, msg: LiveMessage): void {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets(organ)) {
      try {
        ws.send(text);
      } catch {
        // 已經斷線的畫面會自己重新連線
      }
    }
  }

  async webSocketMessage(): Promise<void> {
    // 畫面不會送其他訊息
  }

  async fetch(req: Request): Promise<Response> {
    const storage = this.ctx.storage;
    const m = new URL(req.url).pathname.match(/^\/api\/council\/([a-z0-9-]{1,40})\/live$/);
    if (m) return this.live(req, m[1]);
    const res = await handleCouncil(req, new URL(req.url).pathname, {
      store: {
        get: (k) => storage.get(k),
        put: (k, v) => storage.put(k, v),
        delete: (k) => storage.delete(k),
      },
      // 登入憑證由登入模組驗證
      whoami: (r) => whoami(this.env, r),
      // 職位與權限來自治理紀錄；網站還沒啟用時沒有權限規則，登入的人都當測試人員（和網頁外殼的規則一樣）
      can: async (account, power, organ) => {
        const r = await rolesOf(this.env, account.email);
        return !r.active || hasPower(r, power, organ);
      },
      organs: async () => ORGANS,
      now: () => Date.now(),
      newId: () => crypto.randomUUID().replace(/-/g, '').slice(0, 16),
      notify: (organ, msg) => this.notify(organ, msg),
    });
    return res ?? json({ error: '找不到' }, 404);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/api/auth/')) return env.AUTH.get(env.AUTH.idFromName('site')).fetch(req);
    if (path === '/api/gov' || path.startsWith('/api/gov/')) return env.GOV.get(env.GOV.idFromName('site')).fetch(req);
    if (path === '/api/council' || path.startsWith('/api/council/')) return env.COUNCIL.get(env.COUNCIL.idFromName('site')).fetch(req);
    if (path.startsWith('/api/')) return json({ error: '找不到' }, 404);
    return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
