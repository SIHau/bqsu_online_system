/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { generateKeyPair, signAction } from '@bqsu/core';
import type { KeyPair, Policy } from '@bqsu/core';
import template from '../../../templates/banqiao-2026-10.json';
import { handleGov, rolesFor } from './gov';
import type { GovDeps } from './gov';
import type { Me } from './council';
import { verifyLogEntry } from './log';
import { memoryStore } from './memoryStore';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-28T04:00:00Z');
const at = new Date(T0).toISOString();
const until = new Date(T0 + 200 * DAY).toISOString();
const login = { clientId: 'client-1', hostedDomains: ['school.edu.tw'] };

interface User {
  me: Me;
  key: KeyPair;
  token: string;
}
function user(id: string, name: string): User {
  const key = generateKeyPair();
  return {
    key,
    token: `t${id}`,
    me: { account: { actor: `person:google:${id}`, email: `${id}@school.edu.tw`, name, kind: 'student', firstSeen: at, lastSeen: at, devices: [] }, device: { id: key.id, label: 'Chrome · Windows', firstSeen: at, lastSeen: at } },
  };
}
const builder = user('900001', '系統設計者');
const president = user('310001', '會長');
const speaker = user('310002', '議長');
const student = user('510001', '同學');
const admin = user('310006', '管理員');
const everyone = [builder, president, speaker, student, admin];

function deps(over: Partial<GovDeps> = {}): GovDeps {
  return {
    store: memoryStore(),
    whoami: async (req) => everyone.find((u) => req.headers.get('authorization') === `Bearer ${u.token}`)?.me ?? null,
    initiators: [builder.me.account.email!],
    login,
    template: template as Policy,
    now: () => T0,
    ...over,
  };
}

const get = (d: GovDeps, path: string, u?: User) => handleGov(new Request(`https://x${path}`, { headers: u ? { authorization: `Bearer ${u.token}` } : {} }), path, d);
const act = (d: GovDeps, u: User, type: string, body: unknown, key = u.key) =>
  handleGov(
    new Request('https://x/api/gov/act', { method: 'POST', headers: { authorization: `Bearer ${u.token}` }, body: JSON.stringify({ action: signAction(type, body, key, at) }) }),
    '/api/gov/act',
    d,
  );

async function setup(d: GovDeps, extra: Array<Record<string, unknown>> = []) {
  const policy = (await (await get(d, '/api/gov/template'))!.json() as any).policy as Policy;
  const holders = [
    { office: 'student-union/president', email: president.me.account.email, name: '會長', until },
    { office: 'council/speaker', email: speaker.me.account.email, name: '議長', until },
    ...extra,
  ];
  return act(d, builder, 'gov.setup.start', { policy, holders });
}

describe('治理紀錄 API', () => {
  it('部署設定指定的人送出就生效，不用首長確認；職位給其他模組用', async () => {
    const d = deps();
    const r = await setup(d);
    expect(r!.status).toBe(200);
    const b = await r!.json() as any;
    expect(b.gov).toMatchObject({ status: 'active', epoch: 1, login, awaiting: [] });

    const pm = await (await get(d, '/api/gov/me', president))!.json() as any;
    expect(pm).toMatchObject({ toConfirm: false, can: { confirm: false, reject: false, start: false } });
    expect((await act(d, president, 'gov.setup.confirm', { epoch: 1 }))!.status).toBe(403);
    expect(await rolesFor(d.store, president.me.account.email, T0)).toMatchObject({ active: true, offices: [{ label: '學生會會長', caretaker: false }] });
  });

  it('沒登入只看得到名冊公開的職位、看不到 email；登入的人看得到', async () => {
    const d = deps({ template: { ...(template as Policy), offices: (template as Policy).offices.map((o) => (o.id === 'student-union/president' ? { ...o, public: true } : o)) } });
    await setup(d);
    const pub = (await (await get(d, '/api/gov'))!.json() as any).gov;
    expect(pub.holders).toEqual([{ office: 'student-union/president', name: '會長', until }]);
    expect(pub.personnel.tenures.map((x: { office: string }) => x.office)).toEqual(['student-union/president']);
    expect(pub.personnel.tenures[0].email).toBeUndefined();
    expect(pub.initiator).toEqual({ name: '系統設計者' });
    const mine = (await (await get(d, '/api/gov', student))!.json() as any).gov;
    expect(mine.holders[0].email).toBe('310001@school.edu.tw');
  });

  it('沒被指定的人不能發起', async () => {
    const d = deps();
    const policy = template as Policy;
    const r = await act(d, student, 'gov.setup.start', { policy, holders: [] });
    expect(r!.status).toBe(403);
    expect((await r!.json() as any).error).toBe('只有系統設定指定的帳號可以發起啟用');
  });

  it('沒有裝置簽章、或用別台裝置簽的不收', async () => {
    const d = deps();
    await setup(d);
    const r = await handleGov(new Request('https://x/api/gov/act', { method: 'POST', headers: { authorization: `Bearer ${president.token}` }, body: JSON.stringify({}) }), '/api/gov/act', d);
    expect(r!.status).toBe(400);
    expect((await act(d, president, 'gov.appoint', { office: 'student-union/clerk', email: student.me.account.email }, generateKeyPair()))!.status).toBe(400);
  });

  it('網頁送來的登入設定不採用，一律記部署設定', async () => {
    const d = deps();
    const policy = (await (await get(d, '/api/gov/template'))!.json() as any).policy as Policy;
    await act(d, builder, 'gov.setup.start', { policy, holders: [{ office: 'student-union/president', email: builder.me.account.email, until }], login: { clientId: 'evil', hostedDomains: [] } });
    expect((await (await get(d, '/api/gov'))!.json() as any).gov).toMatchObject({ status: 'active', login });
  });

  it('完整紀錄附裝置簽章，只給首長、測試人員、管理員看', async () => {
    const d = deps();
    await setup(d);
    await act(d, president, 'gov.appoint', { office: 'student-union/clerk', email: student.me.account.email, name: '同學' });
    expect((await get(d, '/api/gov/log', student))!.status).toBe(403);
    const log = (await (await get(d, '/api/gov/log', speaker))!.json() as any).log;
    expect(log.map((r: { type: string }) => r.type)).toEqual(['gov.setup.start', 'gov.appoint']);
    expect(log.every((r: { entry: Parameters<typeof verifyLogEntry>[0] }) => verifyLogEntry(r.entry))).toBe(true);
    expect(log[1].entry).toMatchObject({ actor: 'person:google:310001', deviceLabel: 'Chrome · Windows' });
  });

  it('任免：任命、等同意、宣告同意；畫面拿得到我能做什麼；沒登入看不到 email', async () => {
    const d = deps();
    await setup(d);
    const sm = await (await get(d, '/api/gov/me', speaker))!.json() as any;
    expect(sm.personnel.appoint).toContainEqual({ office: 'council/deputy-speaker', proxy: false, endorse: false });
    expect(sm.personnel.resign).toEqual(['council/speaker']);
    const nominate = await act(d, speaker, 'gov.appoint', { office: 'council/deputy-speaker', email: student.me.account.email, name: '同學', until });
    expect(nominate!.status).toBe(200);
    const after = await nominate!.json() as any;
    expect(after.gov.personnel.pending).toEqual([expect.objectContaining({ n: 2, stage: 'consent', email: student.me.account.email, by: { name: '議長', email: speaker.me.account.email } })]);
    expect(after.me.personnel.consent).toEqual([2]);
    expect(after.me.personnel.withdraw).toEqual([2]);
    const pub = (await (await get(d, '/api/gov'))!.json() as any).gov;
    expect(pub.personnel.pending).toEqual([]);
    expect(pub.personnel.tenures).toEqual([]);
    expect((await act(d, president, 'gov.consent', { appointment: 2, resolution: '通過' }))!.status).toBe(403);
    expect((await act(d, speaker, 'gov.consent', { appointment: 2, resolution: '第一次常會通過' }))!.status).toBe(200);
    expect(await rolesFor(d.store, student.me.account.email, T0)).toMatchObject({ offices: [{ office: 'council/deputy-speaker' }] });
  });
});

describe('顯示名稱', () => {
  it('沒填姓名時用登入時記下的 Google 名字；本人與管理任免的人可以改', async () => {
    const d = deps();
    const policy = (await (await get(d, '/api/gov/template'))!.json() as any).policy as Policy;
    await act(d, builder, 'gov.setup.start', {
      policy,
      holders: [
        { office: 'council/speaker', email: speaker.me.account.email, until },
        { office: 'admin/admin', email: admin.me.account.email },
      ],
    });
    const nameOf = async () => (await (await get(d, '/api/gov', student))!.json() as any).gov.personnel.tenures.find((x: { office: string }) => x.office === 'council/speaker').name;
    expect(await nameOf()).toBeUndefined();
    await get(d, '/api/gov/me', speaker);
    expect(await nameOf()).toBe('議長');
    expect((await (await get(d, '/api/gov/me', admin))!.json() as any).personnel.rename).toEqual([speaker.me.account.email, admin.me.account.email]);
    expect((await act(d, student, 'gov.name.set', { email: speaker.me.account.email, name: '亂改' }))!.status).toBe(403);
    expect((await act(d, speaker, 'gov.name.set', { email: speaker.me.account.email, name: '陳議長' }))!.status).toBe(200);
    expect(await nameOf()).toBe('陳議長');
    expect((await act(d, admin, 'gov.name.set', { email: speaker.me.account.email, name: '' }))!.status).toBe(200);
    expect(await nameOf()).toBe('議長');
  });
});

describe('職務更動 API', () => {
  it('管理員送出要首長背書；畫面拿得到能不能改、能不能背書；生效後名單跟著變', async () => {
    const d = deps();
    await setup(d, [{ office: 'admin/admin', email: admin.me.account.email, name: '管理員' }]);
    const am = await (await get(d, '/api/gov/me', admin))!.json() as any;
    expect(am.amend).toEqual({ edit: { endorse: true }, countersign: false, withdraw: false });
    expect((await (await get(d, '/api/gov/me', speaker))!.json() as any).amend.edit).toBeNull();
    const policy = (await (await get(d, '/api/gov'))!.json() as any).gov.policy as Policy;
    const draft = {
      organs: policy.organs,
      offices: policy.offices.map((o) => (o.id === 'council/clerk' ? { ...o, seats: 5 } : o)),
      resetBy: policy.resetBy,
      basis: '學生議會處務規程修正',
    };
    const r = await act(d, admin, 'gov.office.amend', draft);
    expect(r!.status).toBe(200);
    const b = await r!.json() as any;
    expect(b.gov.amend.pending).toMatchObject({ n: 2, need: ['council'], changes: [{ text: '修改「學生議會收發文承辦人」的席次' }] });
    expect(b.me.amend.withdraw).toBe(true);
    expect((await (await get(d, '/api/gov'))!.json() as any).gov.amend.pending).toBeNull();
    expect((await (await get(d, '/api/gov/me', speaker))!.json() as any).amend.countersign).toBe(true);
    expect((await act(d, president, 'gov.office.countersign', { record: 2 }))!.status).toBe(403);
    const ok = await (await act(d, speaker, 'gov.office.countersign', { record: 2 }))!.json() as any;
    expect(ok.gov.amend.pending).toBeNull();
    expect(ok.gov.policy.offices.find((o: { id: string }) => o.id === 'council/clerk').seats).toBe(5);
  });
});

describe('登入名單的權限', () => {
  it('還沒啟用時只有部署設定指定的帳號；啟用後看發文、任免、職務設定權限，匯出要任免權限', async () => {
    const { accountAccessOf } = await import('./gov');
    const none = { active: false, offices: [], tester: false, admin: false };
    expect(accountAccessOf(none, 'a@x', ['a@x'])).toEqual({ view: true, export: true });
    expect(accountAccessOf(none, 'b@x', ['a@x'])).toEqual({ view: false, export: false });
    const office = (powers: any[]) => ({ active: true, tester: false, admin: false, offices: [{ office: 'o', label: 'o', organ: 'council', caretaker: false, powers }] });
    expect(accountAccessOf(office(['doc.send']), 'b@x', [])).toEqual({ view: true, export: false });
    expect(accountAccessOf(office(['personnel.manage']), 'b@x', [])).toEqual({ view: true, export: true });
    expect(accountAccessOf(office(['meeting.vote']), 'b@x', [])).toEqual({ view: false, export: false });
    expect(accountAccessOf({ ...office([]), admin: true }, 'b@x', [])).toEqual({ view: true, export: true });
  });
});
