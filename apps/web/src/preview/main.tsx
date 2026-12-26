import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { generateKeyPair, signAction } from '@bqsu/core';
import type { CouncilSettings, Sitting } from '@bqsu/core';
import { handleCouncil } from '@bqsu/server/src/council';
import type { CouncilDeps, LiveMessage } from '@bqsu/server/src/council';
import { memoryStore as serverStore } from '@bqsu/server/src/memoryStore';
import { App } from '../App';
import { browserEnv, memoryStore } from '../auth';
import type { AccountInfo, AuthApi, TabStore } from '../auth';
import template from '../../../../templates/banqiao-2026-10.json';
import '../styles.css';

/**
 * 預覽版：不用部署就能操作議事畫面。
 * 伺服器的議事程式直接在瀏覽器裡跑，資料只存在這個分頁；登入是假的（固定一個帳號）。
 * 正式網站不會載入這個檔案。
 */

const at = new Date().toISOString();
const ACTOR = 'person:google:preview';
const account: AccountInfo & { kind: 'student'; firstSeen: string; lastSeen: string; devices: [] } = {
  actor: ACTOR,
  name: '林秘書（預覽帳號）',
  email: 'preview@example.edu.tw',
  kind: 'student',
  firstSeen: at,
  lastSeen: at,
  devices: [],
};

let deviceId = 'preview';
const sockets = new Set<FakeSocket>();
let seq = 0;
const deps: CouncilDeps = {
  store: serverStore(),
  whoami: async () => ({ account, device: { id: deviceId, label: '預覽', firstSeen: at, lastSeen: at } }) as never,
  can: async () => true,
  organs: async () => (template as { organs: Array<{ id: string; name: string }> }).organs.filter((o) => o.id === 'council').map((o) => ({ id: o.id, name: o.name })),
  now: () => Date.now(),
  newId: () => `p${Date.now().toString(36)}${++seq}`,
  notify: (_organ, msg: LiveMessage) => sockets.forEach((s) => s.push(msg)),
};

async function council(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname;
  if (req.method === 'POST') {
    const body = (await req.clone().json().catch(() => ({}))) as { action?: { device?: string } };
    if (body.action?.device) deviceId = body.action.device;
  }
  return (await handleCouncil(req, path, deps)) ?? new Response('{"error":"找不到"}', { status: 404 });
}

// 網頁送出的 /api/council 請求交給瀏覽器裡的議事程式
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const req = new Request(input instanceof Request ? input : new URL(String(input), location.href), init);
  if (new URL(req.url).pathname.startsWith('/api/council')) return council(req);
  return realFetch(input, init);
};

/** 即時通知：同一個分頁裡的畫面互相通知 */
class FakeSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    sockets.add(this);
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
    }, 0);
  }
  push(msg: LiveMessage) {
    setTimeout(() => this.onmessage?.({ data: JSON.stringify(msg) }), 0);
  }
  send() {}
  close() {
    this.readyState = 3;
    sockets.delete(this);
  }
}
(window as unknown as { WebSocket: unknown }).WebSocket = FakeSocket;
// 預覽頁面所在的框不允許跳出確認視窗，直接當作按了確定
window.confirm = () => true;

const api: AuthApi = {
  login: async () => ({ token: 'preview', account, newDevice: false }),
  me: async () => ({ account }),
  logout: async () => {},
  signOutDevice: async () => {},
  signOutAll: async () => {},
  renameDevice: async () => {},
  setPrefs: async () => {},
};

const tabData = new Map<string, string>([['auth.shared', JSON.stringify({ token: 'preview', account })]]);
const tab: TabStore = { get: (k) => tabData.get(k) ?? null, set: (k, v) => void tabData.set(k, v), delete: (k) => void tabData.delete(k) };

/** 範例資料：名冊、黨團、一場開會中的會議 */
async function seed() {
  const key = generateKeyPair();
  const call = async <T,>(path: string, type?: string, body?: unknown): Promise<T> => {
    const r = await council(
      new Request(`https://preview${path}`, {
        method: type ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json' },
        body: type ? JSON.stringify({ action: signAction(type, body, key, new Date().toISOString()) }) : undefined,
      }),
    );
    const j = await r.json();
    if (!r.ok) throw new Error(JSON.stringify(j));
    return j as T;
  };
  const names = ['林秘書', '陳柏宇', '王子晴', '張家豪', '李思妤', '黃冠廷', '吳欣怡', '劉承恩', '蔡雨潔', '楊宗翰', '許芷瑄', '鄭宇翔', '謝佳穎', '郭品睿', '洪若涵'];
  const g = await call<{ settings: CouncilSettings }>('/api/council/council');
  const committees = g.settings.committees ?? [];
  const members = names.map((name, i) => ({
    person: i === 0 ? ACTOR : `person:google:${i + 1}`,
    name,
    order: i + 1,
    party: i % 3 === 0 ? 'a' : i % 3 === 1 ? 'b' : undefined,
    committees: committees.length ? [committees[i % committees.length].id] : [],
    convenes: [],
    roles: i === 1 ? ['speaker'] : i === 2 ? ['deputy-speaker'] : [],
  }));
  await call('/api/council/council/settings', 'council.settings.update', {
    baseVersion: g.settings.version ?? 0,
    settings: {
      ...g.settings,
      seats: 35,
      term: '第十五屆',
      parties: [
        { id: 'a', name: '青年黨團', color: '#2a6fdb' },
        { id: 'b', name: '前進政團', color: '#e8590c' },
      ],
      members,
    },
  });
  const today = new Date().toLocaleDateString('sv');
  let s = (await call<{ sitting: Sitting }>('/api/council/council/sittings', 'council.sitting.create', { kind: 'regular', date: today })).sitting;
  s = (
    await call<{ sitting: Sitting }>(`/api/council/council/sittings/${s.id}`, 'council.sitting.update', {
      sittingId: s.id,
      baseVersion: s.version,
      patch: {
        items: [
          { id: 'i1', section: 'report', kind: 'report', title: '學生會會長施政報告', cosigners: [], explanation: '', note: '' },
          { id: 'i2', section: 'discussion', kind: 'law', title: '擬修正「學生議會組織法」部分條文案', cosigners: [], explanation: '', reading: '一讀', note: '' },
        ],
      },
    })
  ).sitting;
  const op = (type: string, body: object = {}) => call(`/api/council/council/sittings/${s.id}`, type, { sittingId: s.id, ...body });
  await op('council.sitting.publish');
  await op('council.sitting.open');
  for (let i = 0; i < 11; i++) await op('council.attend.set', { person: members[i].person, status: 'present' });
  await op('council.attend.set', { person: members[11].person, status: 'leave', proxy: members[1].person });
}

function Banner() {
  return (
    <div style={{ background: '#fff3bf', color: '#5c3c00', padding: '6px 12px', fontSize: 14, textAlign: 'center' }}>
      預覽版：資料只存在這個分頁，重新整理就回到範例資料。登入的是假的預覽帳號（名冊第 1 位）。
    </div>
  );
}

void seed().then(() => {
  if (!location.pathname.startsWith('/council') && !location.pathname.startsWith('/vote') && !location.pathname.startsWith('/screen')) history.replaceState(null, '', '/council/council');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Banner />
      <App env={browserEnv(memoryStore(), tab, api)} />
    </StrictMode>,
  );
});
