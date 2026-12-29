import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { generateKeyPair, hasPower, signAction, withAdmin, withTesting } from '@bqsu/core';
import type { CouncilSettings, Policy, Sitting } from '@bqsu/core';
import { handleCouncil } from '@bqsu/server/src/council';
import type { CouncilDeps, LiveMessage } from '@bqsu/server/src/council';
import { memoryStore as serverStore } from '@bqsu/server/src/memoryStore';
import { accountsCsv, listAccounts } from '@bqsu/server/src/auth';
import type { Account } from '@bqsu/server/src/auth';
import { accountAccessOf, handleGov, recordRoster, rolesFor } from '@bqsu/server/src/gov';
import { handleSite } from '@bqsu/server/src/site';
import { dumpStore, handleBackup, replaceStore } from '@bqsu/server/src/backup';
import { App } from '../App';
import { browserEnv, memoryStore } from '../auth';
import type { AuthApi, TabStore } from '../auth';
import template from '../../../../templates/banqiao-2026-10.json';
import { navigate } from '../shell/navigate';
import '../styles.css';

/**
 * 預覽版：不用部署就能操作議事畫面。
 * 伺服器的議事程式直接在瀏覽器裡跑，資料只存在這個分頁；登入是假的（固定一個帳號）。
 * 正式網站不會載入這個檔案。
 */

const at = new Date().toISOString();
const ACTOR = 'person:google:preview';
const DOMAIN = 'school.edu.tw';

/** 預覽用的帳號：上方可以切換，看不同身分看到的畫面 */
const PERSONAS: Array<{ id: string; label: string; account: Account }> = [
  { id: 'designer', label: '系統設計者（可以發起啟用）', account: persona('person:google:designer', '系統設計者', `900001@${DOMAIN}`) },
  { id: 'president', label: '王小明（填進名單當學生會會長）', account: persona('person:google:president', '王小明', `310001@${DOMAIN}`, '310001', '高三') },
  { id: 'speaker', label: '陳柏宇（填進名單當議長）', account: persona('person:google:speaker', '陳柏宇', `310002@${DOMAIN}`, '310002', '高三') },
  { id: 'member', label: '林秘書（議員名冊第 1 位；被提名為議會秘書長）', account: persona(ACTOR, '林秘書', `410003@${DOMAIN}`, '410003', '高二') },
  { id: 'admin', label: '張管理（管理員）', account: persona('person:google:admin', '張管理', `310006@${DOMAIN}`, '310006', '高三') },
  { id: 'student', label: '李同學（沒有職位）', account: persona('person:google:student', '李同學', `510009@${DOMAIN}`, '510009', '高一') },
];
function persona(actor: string, name: string, email: string, studentId?: string, grade?: string): Account {
  return { actor, name, email, kind: 'student', ...(studentId ? { studentId, grade } : {}), firstSeen: at, lastSeen: at, devices: [{ id: 'preview', label: 'Chrome · 預覽', firstSeen: at, lastSeen: at }] };
}
let account: Account = PERSONAS[2].account;
const INITIATORS = [PERSONAS[0].account.email!];

let deviceId = 'preview';
const me = () => ({ account, device: { id: deviceId, label: 'Chrome · 預覽', firstSeen: at, lastSeen: at } });
const sockets = new Set<FakeSocket>();
let seq = 0;
const deps: CouncilDeps = {
  store: serverStore(),
  whoami: async () => me() as never,
  // 和正式網站一樣看職位權限：換帳號就能試不同的人看得到什麼
  can: async (a, power, organ) => {
    const r = await rolesFor(govStore, a.email, Date.now());
    return !r.active || hasPower(r, power, organ);
  },
  organs: async () => (template as { organs: Array<{ id: string; name: string }> }).organs.filter((o) => o.id === 'council').map((o) => ({ id: o.id, name: o.name })),
  now: () => Date.now(),
  newId: () => `p${Date.now().toString(36)}${++seq}`,
  notify: (_organ, msg: LiveMessage) => sockets.forEach((s) => s.push(msg)),
  // 名冊帶進人事：和正式網站一樣，名冊上的人擔任學生議員
  syncRoster: (m, organ, members, entry) => recordRoster(govStore, m as never, { organ, members }, entry, { initiators: INITIATORS }, Date.now()),
};

async function council(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname;
  if (req.method === 'POST') {
    const body = (await req.clone().json().catch(() => ({}))) as { action?: { device?: string } };
    if (body.action?.device) deviceId = body.action.device;
  }
  return (await handleCouncil(req, path, deps)) ?? new Response('{"error":"找不到"}', { status: 404 });
}

// 治理紀錄、網站設定、登入名單：同一套伺服器程式在瀏覽器裡跑
const govStore = serverStore();
const authStore = serverStore();
for (const p of PERSONAS) void authStore.put(`acct:${p.account.actor}`, p.account);
const whoami = async (req: Request) => (req.headers.get('authorization') ? (me() as never) : null);

async function server(req: Request, path: string): Promise<Response> {
  if (req.method === 'POST') {
    const body = (await req.clone().json().catch(() => ({}))) as { action?: { device?: string } };
    if (body.action?.device) deviceId = body.action.device;
  }
  const now = Date.now();
  if (path.startsWith('/api/gov')) {
    const r = await handleGov(req, path, { store: govStore, whoami, initiators: INITIATORS, template: template as unknown as Policy, now: () => now });
    if (r) return r;
  }
  if (path.startsWith('/api/site')) {
    const r = await handleSite(req, path, { store: govStore, whoami, roles: (email) => rolesFor(govStore, email, now), initiators: INITIATORS, now: () => now });
    if (r) return r;
  }
  if (path.startsWith('/api/backup/')) {
    const r = await handleBackup(req, path, {
      store: govStore,
      council: { dump: () => dumpStore(deps.store, 'council'), replace: (d) => replaceStore(deps.store, 'council', d) },
      whoami,
      roles: (email) => rolesFor(govStore, email, now),
      initiators: INITIATORS,
      now: () => now,
    });
    if (r) return r;
  }
  if (path === '/api/auth/accounts' || path === '/api/auth/accounts.csv') {
    const access = accountAccessOf(await rolesFor(govStore, account.email, now), account.email, INITIATORS);
    const csv = path.endsWith('.csv');
    if (csv ? !access.export : !access.view) return new Response(JSON.stringify({ error: '你沒有查看登入名單的權限' }), { status: 403 });
    const list = await listAccounts(authStore, now, new URL(req.url).searchParams.get('all') === '1');
    return csv ? new Response(accountsCsv(list.accounts), { headers: { 'content-type': 'text/csv; charset=utf-8' } }) : new Response(JSON.stringify({ ...list, canExport: access.export }));
  }
  return new Response('{"error":"找不到"}', { status: 404 });
}

// 網頁送出的 /api/council 請求交給瀏覽器裡的議事程式
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const req = new Request(input instanceof Request ? input : new URL(String(input), location.href), init);
  const path = new URL(req.url).pathname;
  if (path.startsWith('/api/council')) return council(req);
  if (['/api/gov', '/api/site', '/api/backup/', '/api/auth/accounts'].some((p) => path.startsWith(p))) return server(req, path);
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

/** 每個預覽帳號一份登入狀態與裝置金鑰 */
function envFor(a: Account) {
  const tabData = new Map<string, string>([['auth.shared', JSON.stringify({ token: 'preview', account: a })]]);
  const tab: TabStore = { get: (k) => tabData.get(k) ?? null, set: (k, v) => void tabData.set(k, v), delete: (k) => void tabData.delete(k) };
  return browserEnv(memoryStore(), tab, api);
}
const envs = new Map(PERSONAS.map((p) => [p.id, envFor(p.account)]));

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
    person: i === 0 ? ACTOR : i === 1 ? 'person:google:speaker' : `person:google:${i + 1}`,
    name,
    email: i === 0 ? `410003@${DOMAIN}` : i === 1 ? `310002@${DOMAIN}` : `4100${30 + i}@${DOMAIN}`,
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
  const trial = (await call<{ sitting: Sitting }>('/api/council/council/sittings', 'council.sitting.create', { kind: 'regular', date: today, time: '16:00', practice: true })).sitting;
  await call(`/api/council/council/sittings/${trial.id}`, 'council.sitting.publish', { sittingId: trial.id });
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
  const op = <T = unknown,>(type: string, body: object = {}) => call<T>(`/api/council/council/sittings/${s.id}`, type, { sittingId: s.id, ...body });
  await op('council.sitting.publish');
  await op('council.sitting.open');
  for (let i = 0; i < 11; i++) await op('council.attend.set', { person: members[i].person, status: 'present' });
  await op('council.attend.set', { person: members[11].person, status: 'leave', proxy: members[1].person });
  // 一案已經截止的記名表決：投影畫面的座位圖和議員名單會依選擇上色
  await op('council.item.current', { itemId: 'i2' });
  const voting = await op<{ sitting: Sitting }>('council.vote.open', { itemId: 'i2', method: 'rollcall', question: '本案是否通過一讀', phone: false });
  const voteId = voting.sitting.items.find((i) => i.id === 'i2')!.votes[0].id;
  const choices = ['yes', 'yes', 'no', 'yes', 'abstain', 'yes', 'no', 'yes', 'yes', 'yes', 'yes'];
  await op('council.vote.manual', { voteId, ballots: Object.fromEntries(choices.map((c, i) => [members[i].person, c])) });
  await op('council.vote.close', { voteId });
}

/** 人事的範例資料：已經啟用（測試階段），會長、議長、管理員在任；幾筆任命，其中一筆等議會同意、一筆等首長背書 */
async function seedGov() {
  const prev = account;
  const as = async (id: string, path: string, type: string, body: unknown) => {
    account = PERSONAS.find((p) => p.id === id)!.account;
    const key = generateKeyPair();
    deviceId = key.id;
    const r = await server(
      new Request(`https://preview${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer preview' },
        body: JSON.stringify({ action: signAction(type, body, key, new Date().toISOString()) }),
      }),
      path,
    );
    if (!r.ok) throw new Error(`${type}：${JSON.stringify(await r.json())}`);
  };
  const gov = (id: string, type: string, body: unknown) => as(id, '/api/gov/act', type, body);
  const email = (id: string) => PERSONAS.find((p) => p.id === id)!.account.email!;
  const year = (n: number) => new Date(Date.now() + n * 365 * 86_400_000).toISOString();
  const policy = withTesting(withAdmin(template as unknown as Policy), year(0.25));
  await gov('designer', 'gov.setup.start', {
    policy,
    holders: [
      { office: 'student-union/president', email: email('president'), name: '王小明', until: year(0.6) },
      { office: 'council/speaker', email: email('speaker'), name: '陳柏宇', until: year(0.6) },
      { office: 'admin/admin', email: email('admin'), name: '張管理' },
      { office: 'testing/tester', email: email('designer'), name: '系統設計者' },
    ],
  });
  await as('designer', '/api/site/act', 'site.features.set', { open: ['people', 'council'] });
  await gov('president', 'gov.appoint', { office: 'student-union/clerk', email: `410021@${DOMAIN}`, name: '周文書', basis: '學生會令第 1 號' });
  await gov('speaker', 'gov.appoint', { office: 'council/secretary-general', email: email('member'), name: '林秘書' });
  await gov('admin', 'gov.appoint', { office: 'council/clerk', email: `410022@${DOMAIN}`, name: '吳承辦' });
  // 議長的任期快到了：看守的樣子要等屆滿後才看得到
  account = prev;
}

/** 投影和手機投票沒有選單，從這裡回去 */
const LINKS = [
  ['議員名單', '/council/council'],
  ['會議', '/council/council/sittings'],
  ['投影畫面', '/screen/council'],
  ['手機投票', '/vote/council'],
];

// 預覽的資料只在這個分頁，開新分頁會看不到：改成在原地打開
document.addEventListener(
  'click',
  (e) => {
    const a = (e.target as Element | null)?.closest?.('a');
    if (!a || a.target !== '_blank') return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    e.preventDefault();
    navigate(url.pathname + url.search);
  },
  true,
);

function Root() {
  const [who, setWho] = useState('speaker');
  return (
    <>
      <div style={{ background: '#fff3bf', color: '#5c3c00', padding: '6px 12px', fontSize: 14, textAlign: 'center' }}>
        預覽版：資料只存在這個分頁，重新整理就回到空白。現在的帳號{' '}
        <select
          style={{ width: 'auto', maxWidth: '100%' }}
          value={who}
          onChange={(e) => {
            account = PERSONAS.find((p) => p.id === e.target.value)!.account;
            setWho(e.target.value);
          }}
        >
          {PERSONAS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label} {p.account.email}
            </option>
          ))}
        </select>
        {LINKS.map(([label, path]) => (
          <button key={path} style={{ marginLeft: 6, padding: '2px 8px' }} onClick={() => navigate(path)}>
            {label}
          </button>
        ))}
      </div>
      <App key={who} env={envs.get(who)!} />
    </>
  );
}

void seedGov()
  .then(seed)
  .then(() => {
  if (!['/council', '/vote', '/screen', '/admin', '/people'].some((p) => location.pathname.startsWith(p))) history.replaceState(null, '', (import.meta.env.VITE_PREVIEW_START as string | undefined) ?? '/people');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
});
