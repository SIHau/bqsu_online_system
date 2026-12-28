import { DurableObject } from 'cloudflare:workers';
import { NO_ROLES, accountEmails, googleKeys, hasPower, normEmail } from '@bqsu/core';
import type { GoogleConfig, LoginConfig, Policy, Roles } from '@bqsu/core';
import { handleAuth, json } from './http';
import { handleCouncil } from './council';
import type { LiveMessage, Me } from './council';
import type { LogEntry } from './log';
import { accountAccessOf, appointedFor, govState, handleGov, recordRoster, rolesFor } from './gov';
import { handleSite, readSite } from './site';
import { dumpStore, handleBackup, replaceStore } from './backup';
import template from '../../../templates/banqiao-2026-10.json';
import type { LoginRules } from './auth';

/**
 * 平台 Worker：登入（/api/auth/*）、治理紀錄（/api/gov/*）、網站設定（/api/site/*）、整站備份（/api/backup/*）、議事（/api/council/*）；網頁由 assets 提供。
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
  /** 部署時帶入：GitHub commit 與部署時間（系統狀態顯示） */
  BUILD_SHA?: string;
  BUILD_AT?: string;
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
  const res = await gov(env).fetch(new Request(`https://gov/internal/roles?email=${encodeURIComponent(email)}`));
  return res.ok ? ((await res.json()) as Roles) : NO_ROLES;
}

/** Durable Object storage → 各模組用的 Store */
const doStore = (storage: DurableObjectStorage) => ({
  get: <T>(k: string) => storage.get<T>(k),
  put: (k: string, v: unknown) => storage.put(k, v),
  delete: (k: string) => storage.delete(k),
  list: <T>(prefix: string) => storage.list<T>({ prefix }),
});

const gov = (env: Env) => env.GOV.get(env.GOV.idFromName('site'));

/** 登入規則：學號格式來自網站設定，機關帳號來自治理紀錄裡的職位設定 */
async function loginRules(env: Env): Promise<LoginRules> {
  const res = await gov(env).fetch(new Request('https://gov/internal/login-rules'));
  if (!res.ok) throw new Error(`讀不到登入規則（${res.status}）`);
  return (await res.json()) as LoginRules;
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
        list: (prefix) => storage.list({ prefix }),
      },
      config: googleConfig(this.env),
      trust: async (force) => ({ googleKeys: await googleKeys(force) }),
      // 學號格式在中央管理的網站設定改；機關帳號在職位設定裡
      rules: () => loginRules(this.env),
      // 管理員（與測試階段的測試人員）可以替別人登出裝置
      isAdmin: async (account) => {
        const r = await rolesOf(this.env, account.email);
        return r.admin || r.tester;
      },
      // 登入名單：網站還沒啟用時只有部署設定指定、可以發起啟用的帳號；啟用後看職位權限（使用者 2026-12-28）
      accountAccess: async (account) => accountAccessOf(await rolesOf(this.env, account.email), account.email, setupAdmins(this.env)),
      now: () => Date.now(),
    });
    return res ?? json({ error: '找不到' }, 404);
  }
}

/** 治理紀錄：啟用、確認、退回、停用、測試階段、登入設定（之後的任免也在這裡）；網站設定也在這裡，才能直接算職位 */
export class GovStore extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    const storage = this.ctx.storage;
    const store = doStore(storage);
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/backup/')) {
      const council = this.env.COUNCIL.get(this.env.COUNCIL.idFromName('site'));
      const res = await handleBackup(req, url.pathname, {
        store,
        council: {
          dump: async () => (await (await council.fetch(new Request('https://council/internal/dump'))).json()) as Record<string, unknown>,
          replace: async (data) => {
            const r = await council.fetch(new Request('https://council/internal/replace', { method: 'POST', body: JSON.stringify(data) }));
            if (!r.ok) throw new Error('還原議事資料失敗');
          },
        },
        whoami: (r) => whoami(this.env, r),
        roles: (email) => rolesFor(store, email, Date.now()),
        initiators: setupAdmins(this.env),
        version: { sha: this.env.BUILD_SHA, at: this.env.BUILD_AT },
        now: () => Date.now(),
      });
      return res ?? json({ error: '找不到' }, 404);
    }
    if (url.pathname === '/internal/roster' && req.method === 'POST') {
      const b = (await req.json()) as { me: Me; organ: string; members: Array<{ email: string; name?: string }>; entry?: LogEntry };
      const problem = await recordRoster(store, b.me, { organ: b.organ, members: b.members }, b.entry, { initiators: setupAdmins(this.env), login: loginConfig(this.env) }, Date.now());
      return json({ problem });
    }
    if (url.pathname === '/internal/members') return json({ members: await appointedFor(store, url.searchParams.get('organ') ?? '', Date.now()) });
    if (url.pathname === '/internal/roles') return json(await rolesFor(store, url.searchParams.get('email') ?? undefined, Date.now()));
    if (url.pathname === '/internal/login-rules') {
      const s = await govState(store, Date.now());
      const rules: LoginRules = { studentFormat: (await readSite(store)).studentFormat, organAccounts: s.status === 'active' && s.policy ? accountEmails(s.policy) : [] };
      return json(rules);
    }
    if (url.pathname === '/api/site' || url.pathname.startsWith('/api/site/')) {
      const site = await handleSite(req, url.pathname, {
        store,
        whoami: (r) => whoami(this.env, r),
        roles: (email) => rolesFor(store, email, Date.now()),
        initiators: setupAdmins(this.env),
        version: { sha: this.env.BUILD_SHA, at: this.env.BUILD_AT },
        now: () => Date.now(),
      });
      return site ?? json({ error: '找不到' }, 404);
    }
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
    // 整站備份（只有治理紀錄的實例會呼叫，公開網址到不了 /internal/）
    const path = new URL(req.url).pathname;
    if (path === '/internal/dump') return json(await dumpStore(doStore(storage), 'council'));
    if (path === '/internal/replace' && req.method === 'POST') {
      await replaceStore(doStore(storage), 'council', (await req.json()) as Record<string, unknown>);
      return json({ ok: true });
    }
    const m = path.match(/^\/api\/council\/([a-z0-9-]{1,40})\/live$/);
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
      // 人事任命的議員自動加進名冊（使用者 2026-12-28）
      personnelMembers: async (organ) => {
        const r = await gov(this.env).fetch(new Request(`https://gov/internal/members?organ=${encodeURIComponent(organ)}`));
        return r.ok ? ((await r.json()) as { members: Array<{ email: string; name?: string }> | null }).members : null;
      },
      // 名冊帶進人事：名冊上的人擔任學生議員（使用者 2026-12-28）
      syncRoster: async (me, organ, members, entry) => {
        const r = await gov(this.env).fetch(new Request('https://gov/internal/roster', { method: 'POST', body: JSON.stringify({ me, organ, members, entry }) }));
        if (!r.ok) return `治理紀錄回應 ${r.status}`;
        return ((await r.json()) as { problem: string | null }).problem;
      },
    });
    return res ?? json({ error: '找不到' }, 404);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/api/auth/')) return env.AUTH.get(env.AUTH.idFromName('site')).fetch(req);
    if (path === '/api/gov' || path.startsWith('/api/gov/') || path === '/api/site' || path.startsWith('/api/site/') || path.startsWith('/api/backup/')) return gov(env).fetch(req);
    if (path === '/api/council' || path.startsWith('/api/council/')) return env.COUNCIL.get(env.COUNCIL.idFromName('site')).fetch(req);
    if (path.startsWith('/api/')) return json({ error: '找不到' }, 404);
    return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
