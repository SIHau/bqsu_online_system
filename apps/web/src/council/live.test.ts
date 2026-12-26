import { describe, expect, it } from 'vitest';
import { banqiaoCouncil, generateKeyPair } from '@bqsu/core';
import type { CouncilSettings, RollEntry, Sitting, Vote } from '@bqsu/core';
import { handleCouncil } from '@bqsu/server/src/council';
import type { CouncilDeps, LiveMessage, Me } from '@bqsu/server/src/council';
import { memoryStore } from '@bqsu/server/src/memoryStore';
import type { AuthState } from '../auth';
import { councilApi } from './api';
import { seatPositions, seatsOf, seatTotal } from './hemicycle';
import { liveUrl, parseLive } from './live';
import { motionDoc } from './motion';
import { openSitting } from './room';

const T0 = Date.parse('2026-12-26T04:00:00Z');
const at = new Date(T0).toISOString();

describe('半圓座位圖', () => {
  it('座位數剛好、由左到右、在上半圓', () => {
    for (const n of [1, 5, 13, 35, 120]) {
      const p = seatPositions(n);
      expect(p).toHaveLength(n);
      expect(p.every((s) => s.y >= -1e-9 && Math.hypot(s.x, s.y) <= 1 + 1e-9)).toBe(true);
    }
    const p = seatPositions(35);
    expect(p[0].x).toBeLessThan(0);
    expect(p[34].x).toBeGreaterThan(0);
  });

  it('依黨團排、從缺排最後；請假委託顯示代理；記名表決才顯示選擇', () => {
    const settings: CouncilSettings = { ...banqiaoCouncil(at), seats: 5, parties: [{ id: 'b', name: '乙' }, { id: 'a', name: '甲', color: '#ff0000' }] };
    const roll: RollEntry[] = [
      { person: 'p1', name: '一', titles: [], party: 'a', order: 1 },
      { person: 'p2', name: '二', titles: [], order: 2 },
      { person: 'p3', name: '三', titles: [], party: 'b', order: 3 },
    ];
    const s = { kind: 'regular', attendance: { p1: { status: 'present', at, by: 'p1' }, p3: { status: 'leave', at, by: 'p3', proxy: 'p1' } } } as unknown as Sitting;
    expect(seatTotal(settings, s, roll)).toBe(5);
    const seats = seatsOf(settings, s, roll);
    expect(seats.map((x) => x.person ?? '從缺')).toEqual(['p3', 'p1', 'p2', '從缺', '從缺']);
    expect(seats.map((x) => x.state)).toEqual(['proxy', 'present', 'unknown', 'unknown', 'unknown']);
    expect(seats[1].color).toBe('#ff0000');
    const vote = { method: 'rollcall', ballots: { p1: { choice: 'yes', at, source: 'phone' } } } as unknown as Vote;
    expect(seatsOf(settings, s, roll, vote)[1].choice).toBe('yes');
    expect(seatsOf(settings, s, roll, { ...vote, method: 'ballot' })[1].choice).toBeUndefined();
    expect(seatTotal(settings, { kind: 'committee' }, roll)).toBe(3);
  });
});

describe('議案關係文書', () => {
  it('頁首、標題、說明編號、連署人每列四位', () => {
    const d = motionDoc({ name: '學生議會', term: '第十五屆' }, {
      id: 'i',
      section: 'discussion',
      kind: 'law',
      title: '擬修正學生議會組織法',
      proposer: { kind: 'member', id: 'p', name: '王小明' },
      cosigners: ['甲', '乙', '丙', '丁', '戊'].map((n) => ({ kind: 'member' as const, id: n, name: n })),
      explanation: '一、依法辦理。\n\n請審議。',
      reading: '一讀',
      note: '',
      votes: [],
    });
    expect(d).toMatchObject({ header: '學生議會第十五屆', title: '學生議會關係文書', proposer: '王小明', explanation: ['一、依法辦理。', '二、請審議。'] });
    expect(d.cosignerRows).toEqual([['甲', '乙', '丙', '丁'], ['戊']]);
  });
});

describe('即時更新', () => {
  it('網址與通知格式', () => {
    expect(liveUrl('council', { protocol: 'https:', host: 'a.example' })).toBe('wss://a.example/api/council/council/live');
    expect(liveUrl('council', { protocol: 'http:', host: 'localhost:8787' })).toBe('ws://localhost:8787/api/council/council/live');
    expect(parseLive('{"kind":"sitting","id":"s1","version":3}')).toEqual({ kind: 'sitting', id: 's1', version: 3 });
    expect(parseLive('pong')).toBeNull();
    expect(parseLive('{"kind":"sitting"}')).toBeNull();
    expect(openSitting([{ id: 'a', status: 'closed' }, { id: 'b', status: 'open' }] as never)?.id).toBe('b');
  });
});

function person(n: number, email: string) {
  const device = generateKeyPair();
  const me: Me = { account: { actor: `person:google:${n}`, name: `議員${n}`, email, kind: 'student', firstSeen: at, lastSeen: at, devices: [] }, device: { id: device.id, label: 'iPhone', firstSeen: at, lastSeen: at } };
  const auth: AuthState = { device, token: `t${n}`, account: { actor: me.account.actor, name: me.account.name, email } };
  return { me, auth };
}

describe('開會：簽到、手機投票、代理、宣告、更正', () => {
  it('從開會到散會走一遍', async () => {
    const sec = person(100, 'sec@school.edu.tw');
    const m = [1, 2, 3].map((n) => person(n, `51000${n}@school.edu.tw`));
    const people = [sec, ...m];
    const sent: LiveMessage[] = [];
    let seq = 0;
    const deps: CouncilDeps = {
      store: memoryStore(),
      whoami: async (req) => people.find((p) => req.headers.get('authorization') === `Bearer ${p.auth.token}`)?.me ?? null,
      can: async (a, power) => power === 'meeting.convene' && a.actor === sec.me.account.actor,
      organs: async () => [{ id: 'council', name: '學生議會' }],
      now: () => T0,
      newId: () => `x${++seq}`,
      notify: (_o, msg) => void sent.push(msg),
    };
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (await handleCouncil(new Request(`https://site.example${String(input)}`, init), String(input), deps))!) as typeof globalThis.fetch;
    const as = (p: (typeof people)[number]) => councilApi(p.auth, { fetch, now: () => T0 });
    const chair = as(sec);
    const o = await chair.organ('council');
    // 名冊用學校帳號加入，本人登入後對上
    const members = m.map((p, i) => ({ person: `person:roster:r${i}`, name: '', email: p.me.account.email, committees: [], convenes: [], roles: [], order: i + 1 }));
    await chair.saveSettings('council', o.settings.version, { ...o.settings, members } as unknown as CouncilSettings);
    let s = await chair.createSitting('council', { kind: 'regular', date: '2026-12-26' });
    s = (await chair.act('council', s.id, 'council.sitting.update', { baseVersion: s.version, patch: { items: [{ id: 'i1', section: 'discussion', kind: 'general', title: '甲案', cosigners: [], explanation: '', reading: '', note: '' }] } }))!;
    await chair.act('council', s.id, 'council.sitting.publish');
    expect(sent.at(-1)).toMatchObject({ kind: 'sitting', id: s.id });
    // 開會前請假委託
    await as(m[2]).act('council', s.id, 'council.attend.proxy', { proxy: 'person:roster:r0' });
    await chair.act('council', s.id, 'council.sitting.open');
    await as(m[0]).act('council', s.id, 'council.attend.signin');
    await as(m[1]).act('council', s.id, 'council.attend.signin');

    // 記名、手機投票：受託人代投
    s = (await chair.act('council', s.id, 'council.vote.open', { itemId: 'i1', method: 'rollcall', question: '甲案是否通過', phone: true }))!;
    const v1 = s.items[0].votes[0];
    expect(v1.eligible).toHaveLength(3);
    await as(m[0]).act('council', s.id, 'council.vote.cast', { voteId: v1.id, choice: 'yes' });
    await as(m[0]).act('council', s.id, 'council.vote.cast', { voteId: v1.id, choice: 'yes', for: 'person:roster:r2' });
    await as(m[1]).act('council', s.id, 'council.vote.cast', { voteId: v1.id, choice: 'no' });
    await chair.act('council', s.id, 'council.vote.close', { voteId: v1.id });
    s = (await chair.act('council', s.id, 'council.vote.declare', { voteId: v1.id }))!;
    expect(s.items[0].votes[0].result).toMatchObject({ outcome: 'passed', counts: { yes: 2, no: 1, abstain: 0 } });

    // 無記名：委託人不算出席；本人看得到自己投過，看不到別人
    s = (await chair.act('council', s.id, 'council.vote.open', { itemId: 'i1', method: 'ballot', question: '再表決', phone: true }))!;
    const v2 = s.items[0].votes[1];
    expect(v2.eligible).toHaveLength(2);
    const after = (await as(m[1]).act('council', s.id, 'council.vote.cast', { voteId: v2.id, choice: 'yes' }))!;
    expect(after.items[0].votes[1].voted).toEqual(['person:roster:r1']);
    expect((await as(m[0]).sitting('council', s.id)).items[0].votes[1].voted).toEqual([]);
    await expect(as(m[1]).act('council', s.id, 'council.vote.cast', { voteId: v2.id, choice: 'no' })).rejects.toThrow('不能改');
    await chair.act('council', s.id, 'council.vote.discard', { voteId: v2.id });
    // 更正、散會
    s = (await chair.act('council', s.id, 'council.vote.correct', { voteId: v1.id, outcome: 'failed', counts: { yes: 1, no: 1, abstain: 0 }, reason: '代投登記錯誤' }))!;
    expect(s.items[0].votes[0].corrections).toHaveLength(1);
    s = (await chair.act('council', s.id, 'council.sitting.close'))!;
    expect(s.status).toBe('closed');
    const log = await chair.log('council', s.id);
    expect(log.filter((e) => e.type === 'council.vote.cast')).toHaveLength(4);
  });
});
