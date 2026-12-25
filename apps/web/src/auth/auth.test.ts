import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import { BANQIAO_STUDENT_FORMAT, deviceKeyNonce, verifyActionSignature } from '@bqsu/core';
import { fakeGoogleIssuer } from '@bqsu/core/testing';
import type { GoogleConfig } from '@bqsu/core';
import { handleAuth } from '@bqsu/server/src/http';
import { memoryStore as serverStore } from '@bqsu/server/src/memoryStore';
import { describeDevice, initAuth, loadDevice, signChange, signOut, signOutEverywhere, startLogin } from './auth';
import type { AuthApi, AuthEnv } from './auth';
import { indexedDbStore, memoryStore, memoryTabStore } from './storage';
import { parseGoogleConfig } from './googleConfig';

const config: GoogleConfig = { clientIds: ['client-1'], hostedDomains: ['school.edu.tw'] };
const T0 = Date.parse('2026-12-24T08:00:00Z');
let google: Awaited<ReturnType<typeof fakeGoogleIssuer>>;
beforeAll(async () => {
  google = await fakeGoogleIssuer();
});

/** 用真正的伺服器程式（記憶體儲存）當後端 */
function fakeServer(clock: { now: number }) {
  const store = serverStore();
  const deps = { store, config, trust: async () => ({ googleKeys: [google.jwk] }), rules: async () => ({ studentFormat: BANQIAO_STUDENT_FORMAT, organAccounts: [] }), now: () => clock.now };
  const req = async (path: string, init: RequestInit, token?: string) => {
    const r = (await handleAuth(new Request(`https://site.example${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } }), path, deps))!;
    return { status: r.status, body: (await r.json()) as any };
  };
  let down = false;
  const api: AuthApi = {
    async login(body) {
      const r = await req('/api/auth/login', { method: 'POST', body: JSON.stringify(body) });
      if (r.status !== 200) throw new Error(r.body.error);
      return r.body;
    },
    async me(token) {
      if (down) throw new Error('offline');
      const r = await req('/api/auth/me', {}, token);
      return r.status === 200 ? r.body : null;
    },
    async logout(token) {
      await req('/api/auth/logout', { method: 'POST' }, token);
    },
    async signOutDevice(token, deviceId) {
      await req('/api/auth/devices/signout', { method: 'POST', body: JSON.stringify({ deviceId }) }, token);
    },
    async signOutAll(token) {
      await req('/api/auth/devices/signout-all', { method: 'POST' }, token);
    },
    async renameDevice(token, deviceId, label) {
      await req('/api/auth/devices/rename', { method: 'POST', body: JSON.stringify({ deviceId, label }) }, token);
    },
    async setPrefs(token, prefs) {
      await req('/api/auth/prefs', { method: 'POST', body: JSON.stringify(prefs) }, token);
    },
  };
  return { api, req, setDown: (v: boolean) => void (down = v) };
}

function fakeBrowser(server: ReturnType<typeof fakeServer>, clock: { now: number }, label = 'Chrome · Windows') {
  const b = { store: memoryStore(), tab: memoryTabStore(), assigned: '', url: '/vote/AB12', hash: '' };
  const env: AuthEnv = {
    store: b.store,
    tab: b.tab,
    api: server.api,
    location: {
      origin: 'https://site.example',
      get pathname() {
        return b.url.split('?')[0];
      },
      get search() {
        return b.url.includes('?') ? `?${b.url.split('?')[1]}` : '';
      },
      get hash() {
        return b.hash;
      },
      assign: (u) => void (b.assigned = u),
    },
    replaceUrl: (p) => {
      b.url = p;
      b.hash = '';
    },
    now: () => clock.now,
    randomId: () => 'state-1',
    deviceLabel: () => label,
  };
  return Object.assign(b, { env });
}

async function googleReturns(b: ReturnType<typeof fakeBrowser>, over: Record<string, unknown> = {}) {
  const device = await loadDevice(b.store);
  const state = new URL(b.assigned).searchParams.get('state');
  const token = await google.sign({ iss: 'https://accounts.google.com', aud: 'client-1', sub: '1001', email: '310001@school.edu.tw', hd: 'school.edu.tw', name: '王小明', nonce: deviceKeyNonce(device.id), exp: T0 / 1000 + 3600, ...over });
  b.hash = `#state=${state}&id_token=${token}`;
}

async function signedIn(server: ReturnType<typeof fakeServer>, clock: { now: number }, label?: string, shared = false) {
  const b = fakeBrowser(server, clock, label);
  await startLogin(b.env, config, { shared });
  // Google 交回網站根目錄
  expect(new URL(b.assigned).searchParams.get('redirect_uri')).toBe('https://site.example/');
  b.url = '/';
  await googleReturns(b);
  return { b, s: await initAuth(b.env) };
}

describe('登入模組', () => {
  it('IndexedDB 裡的裝置鑰重新載入後還是同一把', async () => {
    expect((await loadDevice(indexedDbStore())).id).toBe((await loadDevice(indexedDbStore())).id);
  });

  it('從投票頁登入：伺服器發登入憑證，回到投票頁', async () => {
    const clock = { now: T0 };
    const server = fakeServer(clock);
    const { b, s } = await signedIn(server, clock);
    expect(s.error).toBeUndefined();
    expect(s.token).toBeTruthy();
    expect(s.account).toMatchObject({ actor: 'person:google:1001', name: '王小明' });
    expect(b.url).toBe('/vote/AB12');
    expect(s.account).toMatchObject({ kind: 'student', grade: '高三' });
    // 重新載入：用保存的憑證向伺服器確認
    const again = await initAuth(b.env);
    expect(again.account?.actor).toBe('person:google:1001');
    expect(again.offline).toBeUndefined();
  });

  it('id_token 過期不影響：之後都用登入憑證', async () => {
    const clock = { now: T0 };
    const server = fakeServer(clock);
    const { b } = await signedIn(server, clock);
    clock.now = T0 + 5 * 86_400_000;
    expect((await initAuth(b.env)).account?.actor).toBe('person:google:1001');
  });

  it('伺服器連不上時，顯示這台裝置上次的登入資料', async () => {
    const clock = { now: T0 };
    const server = fakeServer(clock);
    const { b } = await signedIn(server, clock);
    server.setDown(true);
    expect(await initAuth(b.env)).toMatchObject({ offline: true, account: { actor: 'person:google:1001' } });
  });

  it('換新裝置登入會標出新裝置；被登出的裝置重新載入就變成沒登入', async () => {
    const clock = { now: T0 };
    const server = fakeServer(clock);
    const phone = await signedIn(server, clock, 'Safari · iPhone');
    const laptop = await signedIn(server, clock, 'Chrome · Windows');
    expect(phone.s.newDevice).toBe(false);
    expect(laptop.s.newDevice).toBe(true);
    expect(laptop.s.account?.devices?.map((d) => d.label)).toEqual(['Chrome · Windows', 'Safari · iPhone']);
    await server.api.signOutDevice(laptop.s.token!, phone.s.device.id);
    expect((await initAuth(phone.b.env)).account).toBeUndefined();
    expect((await initAuth(laptop.b.env)).account).toBeDefined();
  });

  it('別的分頁發起的登入（state 對不上）不收下', async () => {
    const clock = { now: T0 };
    const b = fakeBrowser(fakeServer(clock), clock);
    await startLogin(b.env, config);
    await googleReturns(b);
    b.tab.delete('auth.pending');
    expect(await initAuth(b.env)).toMatchObject({ error: '登入狀態不符，請重新登入' });
  });

  it('非學校帳號、老師帳號：伺服器拒絕，顯示原因', async () => {
    const clock = { now: T0 };
    const b = fakeBrowser(fakeServer(clock), clock);
    await startLogin(b.env, config);
    await googleReturns(b, { email: 'x@gmail.com', hd: undefined });
    const s = await initAuth(b.env);
    expect(s.account).toBeUndefined();
    expect(s.error).toMatch('學校網域');
    await startLogin(b.env, config);
    await googleReturns(b, { email: 'teacher.lin@school.edu.tw' });
    expect((await initAuth(b.env)).error).toMatch('只有學生的學校帳號');
  });

  it('公用電腦：登入只存在這個分頁，關掉分頁就沒了', async () => {
    const clock = { now: T0 };
    const server = fakeServer(clock);
    const { b, s } = await signedIn(server, clock, 'Chrome · Windows', true);
    expect(s).toMatchObject({ shared: true, account: { actor: 'person:google:1001' } });
    expect((await initAuth(b.env)).shared).toBe(true);
    // 關掉分頁 = 分頁的暫存清空
    b.tab.delete('auth.shared');
    expect((await initAuth(b.env)).account).toBeUndefined();
  });

  it('全部裝置都登出', async () => {
    const clock = { now: T0 };
    const server = fakeServer(clock);
    const phone = await signedIn(server, clock, 'Safari · iPhone');
    const laptop = await signedIn(server, clock, 'Chrome · Windows');
    await signOutEverywhere(laptop.b.env, laptop.s);
    expect((await initAuth(phone.b.env)).account).toBeUndefined();
    expect((await initAuth(laptop.b.env)).account).toBeUndefined();
  });

  it('登出後憑證失效，裝置鑰不變', async () => {
    const clock = { now: T0 };
    const server = fakeServer(clock);
    const { b, s } = await signedIn(server, clock);
    await signOut(b.env, s);
    const after = await initAuth(b.env);
    expect(after.account).toBeUndefined();
    expect(after.device.id).toBe(s.device.id);
    expect((await server.req('/api/auth/me', {}, s.token)).status).toBe(401);
  });

  it('修改附上這台裝置的簽章', async () => {
    const clock = { now: T0 };
    const { s } = await signedIn(fakeServer(clock), clock);
    const a = signChange(s, 'notice.put', { title: '公告' }, T0);
    expect(a.device).toBe(s.device.id);
    expect(verifyActionSignature(a)).toBe(true);
  });
});

describe('裝置名稱與設定', () => {
  it('從 User-Agent 猜裝置名稱', () => {
    expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1')).toBe('Safari · iPhone');
    expect(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0')).toBe('Edge · Windows');
  });
  it('Google 設定只有部署設定一個來源', () => {
    expect(parseGoogleConfig('', 'school.edu.tw')).toBeUndefined();
    expect(parseGoogleConfig(' id ', 'School.edu.tw, b.edu.tw')).toEqual({ clientIds: ['id'], hostedDomains: ['school.edu.tw', 'b.edu.tw'] });
  });
});
