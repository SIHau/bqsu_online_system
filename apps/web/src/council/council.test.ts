import { describe, expect, it } from 'vitest';
import { banqiaoCouncil, generateKeyPair, orderedItems } from '@bqsu/core';
import type { CouncilSettings } from '@bqsu/core';
import { handleCouncil } from '@bqsu/server/src/council';
import type { CouncilDeps, Me } from '@bqsu/server/src/council';
import { memoryStore } from '@bqsu/server/src/memoryStore';
import type { AuthState } from '../auth';
import { CouncilError, councilApi } from './api';
import { addCommittee, addMember, addParty, blankItem, itemsForSave, moveItem, moveMember, removeCommittee, removeItem, removeParty, setPartyColor, updateItem, updateMember } from './edit';

const T0 = Date.parse('2026-12-26T04:00:00Z');
const at = new Date(T0).toISOString();

function person(n: number, email?: string) {
  const device = generateKeyPair();
  const me: Me = {
    account: { actor: `person:google:${n}`, name: `議員${n}`, ...(email ? { email } : {}), kind: 'student', firstSeen: at, lastSeen: at, devices: [] },
    device: { id: device.id, label: 'Chrome · Windows', firstSeen: at, lastSeen: at },
  };
  const auth: AuthState = { device, token: `t${n}`, account: { actor: me.account.actor, name: me.account.name, email } };
  return { me, auth };
}

/** 網頁的 API 接到真正的伺服器程式（記憶體儲存） */
function site(convene: string[]) {
  const people: Array<ReturnType<typeof person>> = [];
  let seq = 0;
  const deps: CouncilDeps = {
    store: memoryStore(),
    whoami: async (req) => people.find((p) => req.headers.get('authorization') === `Bearer ${p.auth.token}`)?.me ?? null,
    can: async (a, power) => power === 'meeting.convene' && convene.includes(a.actor),
    organs: async () => [{ id: 'council', name: '學生議會' }],
    now: () => T0,
    newId: () => `s${++seq}`,
  };
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    return (await handleCouncil(new Request(`https://site.example${path}`, init), path, deps))!;
  }) as typeof globalThis.fetch;
  const as = (p?: ReturnType<typeof person>) => {
    if (p && !people.includes(p)) people.push(p);
    return councilApi(p?.auth, { fetch, now: () => T0 });
  };
  return { as };
}

describe('議事網頁的 API', () => {
  it('改議事設定、手動加入議員、建立與編輯會議、公告', async () => {
    const sec = person(100);
    const { as } = site([sec.me.account.actor]);
    const api = as(sec);
    const o = await api.organ('council');
    expect(o.canConvene).toBe(true);
    expect(o.settings.seats).toBe(35);

    let s = o.settings;
    for (const [email, name] of [['510001@school.edu.tw', '王小明'], ['510002@school.edu.tw', '']]) {
      const r = addMember(s, { email, name, grade: '高一' });
      if (!r.ok) throw new Error(r.problem);
      s = r.value;
    }
    const p = addParty(s, '甲黨團');
    if (!p.ok) throw new Error(p.problem);
    s = setPartyColor(p.value, p.value.parties[0].id, '#AA0000');
    s = updateMember(s, s.members[0].person, { party: s.parties[0].id, roles: ['speaker'] });
    const saved = await api.saveSettings('council', o.settings.version, s);
    expect(saved.version).toBe(1);
    expect(saved.parties[0].color).toBe('#aa0000');
    expect(saved.members.map((m) => m.name)).toEqual(['王小明', '']);

    // 版本對不上：別人剛改過
    const stale = await api.saveSettings('council', 0, s).catch((e) => e);
    expect(stale).toBeInstanceOf(CouncilError);
    expect(stale.status).toBe(409);

    // 沒權限的人看到公開版，沒有 email
    const pub = await as().organ('council');
    expect(pub.canConvene).toBe(false);
    expect(JSON.stringify(pub.settings)).not.toContain('510001');

    // 用學校帳號加入的人登入後：補上姓名，議事裡用名冊上的身分碼
    const newbie = person(7, '510002@school.edu.tw');
    const mine = await as(newbie).organ('council');
    expect(mine.me).toBe(saved.members[1].person);
    expect(mine.settings.members[1].name).toBe('議員7');

    const sitting = await api.createSitting('council', { kind: 'regular', date: '2026-12-30' });
    expect(sitting.status).toBe('draft');
    // 草稿別人看不到
    expect((await as().organ('council')).sittings).toHaveLength(0);
    const items = [blankItem('discussion', 'a'), blankItem('report', 'b')].map((i) => ({ ...i, title: `案${i.id}` }));
    const edited = await api.act('council', sitting.id, 'council.sitting.update', { baseVersion: sitting.version, patch: { place: '議場', items: itemsForSave(items) } });
    expect(edited!.place).toBe('議場');
    expect(orderedItems(edited!).map((i) => i.id)).toEqual(['b', 'a']);
    const conflict = await api.act('council', sitting.id, 'council.sitting.update', { baseVersion: sitting.version, patch: { place: 'x' } }).catch((e) => e);
    expect(conflict.status).toBe(409);
    expect(conflict.latest.place).toBe('議場');
    const published = await api.act('council', sitting.id, 'council.sitting.publish');
    expect(published!.status).toBe('published');
    expect((await as().organ('council')).sittings.map((x) => x.id)).toEqual([sitting.id]);
    expect((await api.log('council', sitting.id)).map((e) => e.type)).toEqual(['council.sitting.create', 'council.sitting.update', 'council.sitting.publish']);
  });

  it('草稿撤銷就刪除；沒登入不能修改', async () => {
    const sec = person(100);
    const { as } = site([sec.me.account.actor]);
    const s = await as(sec).createSitting('council', { kind: 'regular', date: '2026-12-30' });
    expect(await as(sec).act('council', s.id, 'council.sitting.cancel')).toBeNull();
    await expect(as().createSitting('council', { kind: 'regular', date: '2026-12-30' })).rejects.toThrow('請先登入');
    await expect(as(person(5)).createSitting('council', { kind: 'regular', date: '2026-12-30' })).rejects.toMatchObject({ status: 403 });
  });
});

describe('名冊與議事設定的編輯', () => {
  const base = (): CouncilSettings => banqiaoCouncil(at);
  it('加入議員要有學校帳號、不能重複；次序重新編號', () => {
    expect(addMember(base(), { email: 'abc' }).ok).toBe(false);
    const a = addMember(base(), { email: 'A@School.edu.tw' }, 'x1');
    if (!a.ok) throw new Error();
    expect(a.value.members[0]).toMatchObject({ person: 'person:roster:x1', email: 'a@school.edu.tw', name: '', order: 1, source: 'manual' });
    expect(addMember(a.value, { email: 'a@school.edu.tw' }).ok).toBe(false);
    const b = addMember(a.value, { email: 'b@school.edu.tw' }, 'x2');
    if (!b.ok) throw new Error();
    expect(moveMember(b.value, 'person:roster:x2', -1).members.map((m) => [m.person, m.order])).toEqual([
      ['person:roster:x2', 1],
      ['person:roster:x1', 2],
    ]);
  });
  it('刪除委員會、黨團時一併整理名冊；召委一定是委員', () => {
    const a = addMember(base(), { email: 'a@school.edu.tw' }, 'x1');
    if (!a.ok) throw new Error();
    const p = addParty(a.value, '乙黨團');
    if (!p.ok) throw new Error();
    let s = updateMember(p.value, 'person:roster:x1', { committees: ['finance'], convenes: ['finance', 'culture'], party: p.value.parties[0].id });
    expect(s.members[0].convenes).toEqual(['finance']);
    s = removeCommittee(s, 'finance');
    expect(s.members[0]).toMatchObject({ committees: [], convenes: [] });
    s = removeParty(s, s.parties[0].id);
    expect(s.members[0].party).toBeUndefined();
    expect(addCommittee(s, '權益與司法委員會').ok).toBe(false);
    expect(setPartyColor(p.value, p.value.parties[0].id, '').parties[0].color).toBeUndefined();
  });
  it('議程：同段落內移動、改段落放到最後、有表決的不能刪', () => {
    let items = [blankItem('discussion', 'a'), blankItem('discussion', 'b'), blankItem('report', 'c')];
    expect(moveItem(items, 'b', -1).map((i) => i.id)).toEqual(['c', 'b', 'a']);
    expect(moveItem(items, 'c', 1).map((i) => i.id)).toEqual(['c', 'a', 'b']);
    items = updateItem(items, 'a', { section: 'extempore' });
    expect(orderedItems({ items }).map((i) => i.id)).toEqual(['c', 'b', 'a']);
    const voted = items.map((i) => (i.id === 'b' ? { ...i, votes: [{} as never] } : i));
    expect(removeItem(voted, 'b').ok).toBe(false);
    expect(removeItem(voted, 'a')).toMatchObject({ ok: true });
    expect('votes' in itemsForSave(items)[0]).toBe(false);
  });
});
