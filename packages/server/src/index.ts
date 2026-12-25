import { DurableObject } from 'cloudflare:workers';
import { BANQIAO_STUDENT_FORMAT, googleKeys } from '@bqsu/core';
import type { GoogleConfig } from '@bqsu/core';
import { handleAuth, json } from './http';
import type { LoginRules } from './auth';

/**
 * 平台 Worker。這一輪只有登入（/api/auth/*）；網頁由 assets 提供。
 * 部署設定在整理部署那一輪加入。
 */
export interface Env {
  AUTH: DurableObjectNamespace<AuthStore>;
  ASSETS?: Fetcher;
  /** 和網頁同一組：Actions Variables GOOGLE_CLIENT_ID、GOOGLE_HOSTED_DOMAIN */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_HOSTED_DOMAIN?: string;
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
      now: () => Date.now(),
    });
    return res ?? json({ error: '找不到' }, 404);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/api/auth/')) return env.AUTH.get(env.AUTH.idFromName('site')).fetch(req);
    if (path.startsWith('/api/')) return json({ error: '找不到' }, 404);
    return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
