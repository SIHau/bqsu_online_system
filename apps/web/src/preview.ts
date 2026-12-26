import { BANQIAO_STUDENT_FORMAT, deviceKeyNonce } from '@bqsu/core';
import { fakeGoogleIssuer } from '@bqsu/core/testing';
import { handleAuth } from '@bqsu/server/src/http';
import { handleCouncil } from '@bqsu/server/src/council';
import type { Me } from '@bqsu/server/src/council';
import type { Store } from '@bqsu/server/src/auth';
import template from '../../../templates/banqiao-2026-10.json';
import { indexedDbStore, loadDevice } from './auth';

/**
 * 預覽模式（只在 VITE_PREVIEW=1 建置時載入）：不需要伺服器與 Google，
 * 在瀏覽器裡跑真正的伺服器程式（登入、議事），資料存在這個瀏覽器的 localStorage。
 * 進來時自動用一個示範學生帳號登入，讓審查的人直接看到登入後的畫面。
 */

const PREFIX = 'bqsu.preview:';
const store: Store = {
  get: async <T>(k: string) => {
    const v = localStorage.getItem(PREFIX + k);
    return v == null ? undefined : (JSON.parse(v) as T);
  },
  put: async (k, v) => localStorage.setItem(PREFIX + k, JSON.stringify(v)),
  delete: async (k) => {
    const had = localStorage.getItem(PREFIX + k) != null;
    localStorage.removeItem(PREFIX + k);
    return had;
  },
};

const config = { clientIds: ['preview'], hostedDomains: ['school.edu.tw'] };
const ORGANS = (template as { organs: Array<{ id: string; name: string }> }).organs.map((o) => ({ id: o.id, name: o.name }));
const google = await fakeGoogleIssuer();
const now = () => Date.now();
const authDeps = {
  store,
  config,
  trust: async () => ({ googleKeys: [google.jwk] }),
  rules: async () => ({ studentFormat: BANQIAO_STUDENT_FORMAT, organAccounts: [] }),
  now,
};

async function api(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname;
  const auth = await handleAuth(req, path, authDeps);
  if (auth) return auth;
  const council = await handleCouncil(req, path, {
    store,
    whoami: async (r) => {
      const h = r.headers.get('authorization');
      if (!h) return null;
      const res = await handleAuth(new Request('https://preview/api/auth/me', { headers: { authorization: h } }), '/api/auth/me', authDeps);
      return res?.ok ? ((await res.json()) as Me) : null;
    },
    can: async () => true,
    organs: async () => ORGANS,
    now,
    newId: () => crypto.randomUUID().replace(/-/g, '').slice(0, 16),
  });
  return council ?? new Response(JSON.stringify({ error: '預覽沒有這個功能' }), { status: 404 });
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const req = new Request(input instanceof Request ? input : new URL(String(input), 'https://preview.local'), init);
  return new URL(req.url).pathname.startsWith('/api/') ? api(req) : realFetch(input, init);
};
// 即時通知在預覽裡沒有伺服器，改成什麼都不做的連線
(window as unknown as { WebSocket: unknown }).WebSocket = class {
  readyState = 0;
  send() {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
};

/** 用示範帳號登入：走真正的登入流程（伺服器驗 id_token、發登入憑證），只是 Google 換成本機假扮的 */
async function demoLogin() {
  const device = await loadDevice(indexedDbStore());
  const idToken = await google.sign({
    iss: 'https://accounts.google.com',
    aud: 'preview',
    sub: '1001',
    email: '310001@school.edu.tw',
    hd: 'school.edu.tw',
    name: '王小明',
    nonce: deviceKeyNonce(device.id),
    exp: Math.floor(now() / 1000) + 3600,
  });
  const res = await api(new Request('https://preview.local/api/auth/login', { method: 'POST', body: JSON.stringify({ idToken, deviceId: device.id, deviceLabel: '預覽瀏覽器' }) }));
  const r = (await res.json()) as { token: string; account: unknown };
  await indexedDbStore().set('auth.session', { token: r.token, account: r.account });
}

const start = location.href;
const saved = await indexedDbStore().get<{ token: string }>('auth.session');
const me = saved && (await api(new Request('https://preview.local/api/auth/me', { headers: { authorization: `Bearer ${saved.token}` } })));
if (!me?.ok) await demoLogin();
// 網址用一般路徑；預覽網頁本身的網址不是網站的路徑，從首頁開始
history.replaceState(null, '', '/');

/** 預覽工具列：重新登入示範帳號、清除預覽資料 */
function toolbar() {
  const bar = document.createElement('div');
  bar.className = 'preview-bar';
  bar.innerHTML = '<span>預覽模式：資料只存在這個瀏覽器</span>';
  const button = (label: string, f: () => Promise<void> | void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('click', async () => {
      await f();
      history.replaceState(null, '', start);
      location.reload();
    });
    bar.append(b);
  };
  button('重新登入示範帳號', demoLogin);
  button('清除預覽資料', async () => {
    for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
    await indexedDbStore().delete('auth.session');
  });
  document.body.prepend(bar);
}
toolbar();
