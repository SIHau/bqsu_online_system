import { describe, expect, it } from 'vitest';
import { generateKeyPair, signAction } from '@bqsu/core';
import type { KeyPair, Sitting } from '@bqsu/core';
import { handleCouncil } from './council';
import type { CouncilDeps, Me } from './council';
import { verifyLogEntry } from './log';
import { memoryStore } from './memoryStore';

const T0 = Date.parse('2026-12-25T04:00:00Z');
const at = new Date(T0).toISOString();

interface User {
  me: Me;
  key: KeyPair;
  token: string;
}
function user(n: number, label = 'Chrome · Windows'): User {
  const key = generateKeyPair();
  const actor = `person:google:${n}`;
  return {
    key,
    token: `t${n}`,
    me: { account: { actor, name: `議員${n}`, kind: 'student', firstSeen: at, lastSeen: at, devices: [] }, device: { id: key.id, label, firstSeen: at, lastSeen: at } },
  };
}

const secretary = user(100);
const members = [1, 2, 3, 4].map((n) => user(n, 'Safari · iPhone'));
const everyone = [secretary, ...members];

function deps(convene: string[] = [secretary.me.account.actor]): CouncilDeps {
  let seq = 0;
  return {
    store: memoryStore(),
    whoami: async (req) => everyone.find((u) => req.headers.get('authorization') === `Bearer ${u.token}`)?.me ?? null,
    can: async (a, power) => power === 'meeting.convene' && convene.includes(a.actor),
    organs: async () => [{ id: 'council', name: '學生議會' }, { id: 'student-union', name: '學生會' }],
    now: () => T0,
    newId: () => `id${++seq}`,
  };
}

async function call(d: CouncilDeps, path: string, opts: { as?: User; type?: string; body?: unknown } = {}) {
  const init: RequestInit = { method: opts.type ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(opts.as ? { authorization: `Bearer ${opts.as.token}` } : {}) } };
  if (opts.type) init.body = JSON.stringify({ action: signAction(opts.type, opts.body ?? {}, opts.as!.key, at) });
  const r = await handleCouncil(new Request(`https://site.example${path}`, init), path, d);
  return { status: r!.status, body: (await r!.json()) as Record<string, any> };
}

async function setup() {
  const d = deps();
  const g = await call(d, '/api/council/council', { as: secretary });
  const settings = {
    ...g.body.settings,
    parties: [{ id: 'a', name: '甲黨團', color: '#123456' }],
    members: members.map((u, i) => ({ person: u.me.account.actor, name: u.me.account.name, email: `31000${i}@school.edu.tw`, committees: [], convenes: [], roles: i === 0 ? ['speaker'] : [], order: i + 1, party: 'a' })),
  };
  const put = await call(d, '/api/council/council/settings', { as: secretary, type: 'council.settings.update', body: { baseVersion: 0, settings } });
  expect(put.status).toBe(200);
  const c = await call(d, '/api/council/council/sittings', { as: secretary, type: 'council.sitting.create', body: { kind: 'regular', date: '2026-12-26' } });
  const id = c.body.sitting.id as string;
  const op = (as: User, type: string, body: Record<string, unknown> = {}) => call(d, `/api/council/council/sittings/${id}`, { as, type, body: { sittingId: id, ...body } });
  return { d, id, op };
}

describe('/api/council', () => {
  it('議事設定：有權限才能改、版本對不上擋下、公開版沒有 email', async () => {
    const { d } = await setup();
    const pub = await call(d, '/api/council/council');
    expect(pub.body.settings.members[0].email).toBeUndefined();
    expect(pub.body.settings.parties[0].color).toBe('#123456');
    expect((await call(d, '/api/council/council', { as: secretary })).body.settings.members[0].email).toBe('310000@school.edu.tw');
    expect((await call(d, '/api/council/council/settings', { as: members[1], type: 'council.settings.update', body: { baseVersion: 1, settings: pub.body.settings } })).status).toBe(403);
    expect((await call(d, '/api/council/council/settings', { as: secretary, type: 'council.settings.update', body: { baseVersion: 0, settings: pub.body.settings } })).status).toBe(409);
  });

  it('其他機關也能開會，用預設規則；不存在的機關回 404', async () => {
    const d = deps();
    expect((await call(d, '/api/council/student-union')).body.settings.name).toBe('學生會');
    expect((await call(d, '/api/council/nope')).status).toBe(404);
    expect((await call(d, '/api/council')).body.organs).toHaveLength(2);
  });

  it('草稿只有管理的人看得到，公告後大家都看得到', async () => {
    const { d, id, op } = await setup();
    expect((await call(d, '/api/council/council')).body.sittings).toEqual([]);
    expect((await call(d, `/api/council/council/sittings/${id}`)).status).toBe(404);
    await op(secretary, 'council.sitting.publish');
    expect((await call(d, '/api/council/council')).body.sittings[0]).toMatchObject({ id, status: 'published', title: '第一次常務會議' });
  });

  it('測試會議只有相關人員看得到', async () => {
    const { d } = await setup();
    const outsider = user(50);
    everyone.push(outsider);
    const c = await call(d, '/api/council/council/sittings', { as: secretary, type: 'council.sitting.create', body: { kind: 'regular', date: '2026-12-27', practice: true } });
    const id = c.body.sitting.id as string;
    const path = `/api/council/council/sittings/${id}`;
    const seen = async (as?: User) => {
      const list = (await call(d, '/api/council/council', { as })).body.sittings.some((s: { id: string }) => s.id === id);
      const one = (await call(d, path, { as })).status === 200;
      const log = (await call(d, `${path}/log`, { as })).status === 200;
      expect([one, log]).toEqual([list, list]);
      return list;
    };
    expect([await seen(secretary), await seen(members[1])]).toEqual([true, false]); // 草稿
    for (const type of ['council.sitting.publish', 'council.sitting.open']) {
      expect((await call(d, path, { as: secretary, type, body: { sittingId: id } })).status).toBe(200);
      expect([await seen(secretary), await seen(members[1]), await seen(outsider), await seen()]).toEqual([true, true, false, false]);
    }
    // 有列席權限的人也看得到
    const can = d.can;
    d.can = async (a, power, organ) => (power === 'meeting.attend' && a.actor === outsider.me.account.actor) || can(a, power, organ);
    expect(await seen(outsider)).toBe(true);
    // 網站啟用前 can 一律放行，但看不看得到測試會議照真的權限算
    d.can = async () => true;
    d.holds = async () => false;
    expect([await seen(secretary), await seen(members[1]), await seen(outsider)]).toEqual([true, true, false]);
    everyone.pop();
  });

  it('編輯附版本，衝突時回 409 與最新內容', async () => {
    const { op } = await setup();
    expect((await op(secretary, 'council.sitting.update', { baseVersion: 1, patch: { place: '會議室' } })).status).toBe(200);
    const r = await op(secretary, 'council.sitting.update', { baseVersion: 1, patch: { place: '禮堂' } });
    expect(r.status).toBe(409);
    expect(r.body.latest.place).toBe('會議室');
  });

  it('簽章要屬於這次登入的裝置、會議要對得上', async () => {
    const { d, id } = await setup();
    const other = generateKeyPair();
    const bad = await handleCouncil(
      new Request(`https://site.example/api/council/council/sittings/${id}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${secretary.token}` },
        body: JSON.stringify({ action: signAction('council.sitting.publish', { sittingId: id }, other, at) }),
      }),
      `/api/council/council/sittings/${id}`,
      d,
    );
    expect(bad!.status).toBe(400);
    expect((await call(d, `/api/council/council/sittings/${id}`, { as: secretary, type: 'council.sitting.publish', body: { sittingId: 'other' } })).status).toBe(400);
  });

  it('開會、簽到、代理、手機投票、宣告；紀錄可以重驗，公開紀錄不含裝置', async () => {
    const { d, id, op } = await setup();
    await op(secretary, 'council.sitting.update', { baseVersion: 1, patch: { items: [{ id: 'i1', section: 'discussion', kind: 'general', title: '提案', reading: '' }] } });
    await op(secretary, 'council.sitting.publish');
    expect((await op(members[3], 'council.attend.proxy', { proxy: members[0].me.account.actor })).status).toBe(200);
    await op(secretary, 'council.sitting.open');
    for (const u of members.slice(0, 3)) expect((await op(u, 'council.attend.signin')).status).toBe(200);
    const opened = await op(secretary, 'council.vote.open', { itemId: 'i1', question: '照案通過', method: 'rollcall', phone: true });
    const voteId = (opened.body.sitting as Sitting).items[0].votes[0].id;
    expect((opened.body.sitting as Sitting).items[0].votes[0].eligible).toHaveLength(4);
    await op(members[0], 'council.vote.cast', { voteId, choice: 'yes' });
    await op(members[0], 'council.vote.cast', { voteId, choice: 'yes', for: members[3].me.account.actor });
    await op(members[1], 'council.vote.cast', { voteId, choice: 'no' });
    const declared = await op(secretary, 'council.vote.declare', { voteId });
    expect(declared.body.sitting.items[0].votes[0].result).toMatchObject({ outcome: 'passed', counts: { yes: 2, no: 1, abstain: 0 } });

    const full = await call(d, `/api/council/council/sittings/${id}/log`, { as: secretary });
    const cast = full.body.log.find((e: any) => e.type === 'council.vote.cast' && e.entry?.body?.for);
    expect(cast).toMatchObject({ actor: members[0].me.account.actor, deviceLabel: 'Safari · iPhone' });
    expect(full.body.log.every((e: any) => !e.entry || verifyLogEntry(e.entry))).toBe(true);
    const pub = await call(d, `/api/council/council/sittings/${id}/log`);
    expect(pub.body.log.map((e: any) => e.type)).toEqual(['council.sitting.publish', 'council.sitting.open', 'council.vote.open', 'council.vote.declare']);
    expect(pub.body.log[0].entry).toBeUndefined();
  });

  it('無記名投票：紀錄只寫誰投過、不存簽章；公開的會議資料不列誰投過', async () => {
    const { d, id, op } = await setup();
    await op(secretary, 'council.sitting.update', { baseVersion: 1, patch: { items: [{ id: 'i1', section: 'election', kind: 'personnel', title: '同意案', reading: '' }] } });
    await op(secretary, 'council.sitting.open');
    for (const u of members) await op(u, 'council.attend.signin');
    const opened = await op(secretary, 'council.vote.open', { itemId: 'i1', method: 'ballot', phone: true });
    const voteId = (opened.body.sitting as Sitting).items[0].votes[0].id;
    await op(members[1], 'council.vote.cast', { voteId, choice: 'no' });
    const log = (await call(d, `/api/council/council/sittings/${id}/log`, { as: secretary })).body.log;
    const cast = log.find((e: any) => e.type === 'council.vote.cast');
    expect(cast.entry).toBeUndefined();
    expect(JSON.stringify(log)).not.toContain('"no"');
    const pub = await call(d, `/api/council/council/sittings/${id}`, { as: members[2] });
    expect(pub.body.sitting.items[0].votes[0].voted).toEqual([]);
    expect(pub.body.sitting.items[0].votes[0].secretCounts.no).toBe(1);
  });

  it('沒登入不能修改；草稿撤銷就是刪除', async () => {
    const { d, id, op } = await setup();
    const r = await handleCouncil(new Request(`https://site.example/api/council/council/sittings/${id}`, { method: 'POST', body: '{}' }), `/api/council/council/sittings/${id}`, d);
    expect(r!.status).toBe(401);
    expect((await op(secretary, 'council.sitting.cancel')).body).toEqual({ deleted: true });
    expect((await call(d, `/api/council/council/sittings/${id}`, { as: secretary })).status).toBe(404);
  });

  it('用學校帳號加入名冊：本人登入後補上姓名、可以簽到；公開名冊看不到帳號', async () => {
    const d = deps();
    const newbie = user(7);
    newbie.me.account.email = '510123@school.edu.tw';
    everyone.push(newbie);
    try {
      const g = await call(d, '/api/council/council', { as: secretary });
      const settings = { ...g.body.settings, members: [{ person: 'person:roster:abc123', name: '', email: '510123@School.edu.tw', committees: [], convenes: [], roles: [], order: 1 }] };
      expect((await call(d, '/api/council/council/settings', { as: secretary, type: 'council.settings.update', body: { baseVersion: 0, settings } })).status).toBe(200);
      const bad = { ...settings, version: 1, members: [{ ...settings.members[0], email: '' }] };
      expect((await call(d, '/api/council/council/settings', { as: secretary, type: 'council.settings.update', body: { baseVersion: 1, settings: bad } })).status).toBe(400);
      const pub = await call(d, '/api/council/council');
      expect(JSON.stringify(pub.body)).not.toContain('510123');
      const mine = await call(d, '/api/council/council', { as: newbie });
      expect(mine.body.me).toBe('person:roster:abc123');
      expect(mine.body.settings.members[0].name).toBe('議員7');
      expect(mine.body.settings.version).toBe(2);
      const c = await call(d, '/api/council/council/sittings', { as: secretary, type: 'council.sitting.create', body: { kind: 'regular', date: '2026-12-26' } });
      const id = c.body.sitting.id as string;
      const op = (as: User, type: string, body: Record<string, unknown> = {}) => call(d, `/api/council/council/sittings/${id}`, { as, type, body: { sittingId: id, ...body } });
      expect((await op(secretary, 'council.sitting.open')).status).toBe(200);
      const r = await op(newbie, 'council.attend.signin');
      expect(r.status).toBe(200);
      expect(r.body.sitting.attendance['person:roster:abc123'].status).toBe('present');
    } finally {
      everyone.pop();
    }
  });
});

describe('名冊帶進人事', () => {
  it('存名冊時帶進人事；人事回問題還是存（以議事名冊為主），只回提醒', async () => {
    const sent: Array<{ organ: string; members: Array<{ email: string; name?: string }> }> = [];
    let problem: string | null = null;
    const d: CouncilDeps = { ...deps(), syncRoster: async (_me, organ, list) => (sent.push({ organ, members: list }), problem) };
    const g = await call(d, '/api/council/council', { as: secretary });
    const settings = { ...g.body.settings, members: [{ person: 'person:roster:x1', name: '甲', email: '310001@school.edu.tw', committees: [], convenes: [], roles: [], order: 1 }] };
    expect((await call(d, '/api/council/council/settings', { as: secretary, type: 'council.settings.update', body: { baseVersion: 0, settings } })).status).toBe(200);
    expect(sent).toEqual([{ organ: 'council', members: [{ email: '310001@school.edu.tw', name: '甲' }] }]);
    problem = '不行';
    const r = await call(d, '/api/council/council/settings', { as: secretary, type: 'council.settings.update', body: { baseVersion: 1, settings: { ...settings, members: [] } } });
    expect(r).toMatchObject({ status: 200, body: { personnel: '名冊已儲存，但還沒帶進人事：不行' } });
    expect((await call(d, '/api/council/council', { as: secretary })).body.settings.members).toHaveLength(0);
  });
});
