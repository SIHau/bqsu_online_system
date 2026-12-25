import { beforeAll, describe, expect, it } from 'vitest';
import { BANQIAO_STUDENT_FORMAT, deviceKeyNonce, generateKeyPair } from '@bqsu/core';
import { fakeGoogleIssuer } from '@bqsu/core/testing';
import type { RsaJwk } from '@bqsu/core';
import { handleAuth } from './http';
import type { AuthDeps } from './http';
import { memoryStore } from './memoryStore';

const T0 = Date.parse('2026-12-24T08:00:00Z');
const device = generateKeyPair().id;
let google: Awaited<ReturnType<typeof fakeGoogleIssuer>>;
beforeAll(async () => {
  google = await fakeGoogleIssuer();
});

function deps(keys: { cached: RsaJwk[] }): AuthDeps & { fetched: number } {
  const d = {
    store: memoryStore(),
    config: { clientIds: ['client-1'], hostedDomains: ['school.edu.tw'] },
    fetched: 0,
    trust: async (force: boolean) => {
      if (force) {
        d.fetched++;
        keys.cached = [google.jwk];
      }
      return { googleKeys: keys.cached };
    },
    rules: async () => ({ studentFormat: BANQIAO_STUDENT_FORMAT, organAccounts: [] }),
    now: () => T0,
  };
  return d;
}

const call = (d: AuthDeps, path: string, init: RequestInit & { token?: string } = {}) =>
  handleAuth(
    new Request(`https://site.example${path}`, { ...init, headers: { 'content-type': 'application/json', ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) } }),
    path,
    d,
  ).then(async (r) => ({ status: r!.status, body: (await r!.json()) as Record<string, any> }));

describe('/api/auth', () => {
  it('登入、查自己、登出', async () => {
    const d = deps({ cached: [] });
    const idToken = await google.sign({ iss: 'https://accounts.google.com', aud: 'client-1', sub: '7', email: '310001@school.edu.tw', hd: 'school.edu.tw', nonce: deviceKeyNonce(device), exp: T0 / 1000 + 3600 });
    const login = await call(d, '/api/auth/login', { method: 'POST', body: JSON.stringify({ idToken, deviceId: device, deviceLabel: 'Chrome · Windows' }) });
    expect(login.status).toBe(200);
    // 第一次遇到這把 Google 金鑰：自動重新取得一次
    expect(d.fetched).toBe(1);
    const token = login.body.token as string;
    expect((await call(d, '/api/auth/me', { token })).body.account.actor).toBe('person:google:7');
    expect((await call(d, '/api/auth/me')).status).toBe(401);
    expect((await call(d, '/api/auth/logout', { method: 'POST', token })).status).toBe(200);
    expect((await call(d, '/api/auth/me', { token })).status).toBe(401);
  });

  it('提供網頁用的 Google 設定', async () => {
    expect((await call(deps({ cached: [] }), '/api/auth/config')).body).toEqual({ google: { clientId: 'client-1', hostedDomains: ['school.edu.tw'] } });
  });

  it('不是 /api/auth 的路徑交給別的模組', async () => {
    expect(await handleAuth(new Request('https://site.example/api/gov'), '/api/gov', deps({ cached: [] }))).toBeNull();
  });
});
