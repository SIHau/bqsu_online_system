import { describe, expect, it } from 'vitest';
import {
  applySittingOp,
  banqiaoCouncil,
  cleanSettings,
  createSitting,
  declaredItems,
  evaluateVote,
  freezeRoll,
  memberFor,
  mergePersonnel,
  partyColor,
  presentList,
  publicSitting,
  quorumStatus,
  sittingName,
  vacancies,
} from './index';
import type { CouncilSettings, OpContext, Sitting, SittingOpType, Vote } from './index';

const NOW = '2026-12-25T04:10:00.000Z';
const P = (n: number) => `person:google:${n}`;

function council(n = 6): CouncilSettings {
  const base = banqiaoCouncil(NOW);
  const r = cleanSettings(
    {
      ...base,
      term: '第十五屆',
      parties: [{ id: 'a', name: '甲黨團', color: '#FF0000' }, { id: 'b', name: '乙黨團' }],
      members: Array.from({ length: n }, (_, i) => ({ person: P(i + 1), name: `議員${i + 1}`, committees: i < 3 ? ['finance'] : [], convenes: i === 0 ? ['finance'] : [], roles: i === 0 ? ['speaker'] : [], order: i + 1, party: i % 2 ? 'a' : undefined })),
    },
    base,
  );
  if (!r.ok) throw new Error(r.problem);
  return r.settings;
}

let seq = 0;
const ctx = (actor: string, settings: CouncilSettings, extra: Partial<OpContext> = {}): OpContext => ({ actor, now: NOW, settings, canConvene: false, canAttend: false, newId: () => `id${++seq}`, ...extra });

function run(c: OpContext, s: Sitting, type: SittingOpType, body: unknown): Sitting {
  const r = applySittingOp(c, s, type, body);
  if (!r.ok) throw new Error(r.problem);
  return r.sitting;
}

/** 建好、加一案、開會、全員簽到 */
function openSitting(settings: CouncilSettings, kind: 'regular' | 'personnel' = 'regular') {
  const sec = ctx(P(99), settings, { canConvene: true });
  const created = createSitting(sec, { kind: 'regular', date: '2026-12-26' });
  if (!created.ok) throw new Error(created.problem);
  let s = run(sec, created.sitting, 'council.sitting.update', {
    baseVersion: 1,
    patch: { items: [{ id: 'i1', section: kind === 'personnel' ? 'election' : 'discussion', kind: kind === 'personnel' ? 'personnel' : 'law', title: '本席擬具修正草案案', reading: '二讀' }] },
  });
  s = run(sec, s, 'council.sitting.publish', {});
  s = run(sec, s, 'council.sitting.open', {});
  return { sec, s };
}

describe('議事設定', () => {
  it('黨團顏色：自選的照用、沒選的自動配、無黨籍灰色', () => {
    const s = council();
    expect(partyColor(s, 'a')).toBe('#ff0000');
    expect(partyColor(s, 'b')).toMatch(/^#/);
    expect(partyColor(s, undefined)).toBe('#adb5bd');
    expect(cleanSettings({ ...s, parties: [{ id: 'x', name: '丙', color: 'red' }] }, s)).toMatchObject({ ok: false });
  });
  it('同一人不能出現兩次；席次、委員會人數不檢查', () => {
    const s = council(40);
    expect(vacancies(s).total).toBe(0);
    expect(cleanSettings({ ...s, members: [...s.members, s.members[0]] }, s)).toMatchObject({ ok: false });
  });
  it('分年級從缺', () => {
    const s = { ...council(2), seatsByGrade: [{ grade: '高一', seats: 8 }, { grade: '高二', seats: 2 }] };
    s.members[0].grade = '高一';
    expect(vacancies(s)).toEqual({ total: 8, byGrade: [{ grade: '高一', vacant: 7 }, { grade: '高二', vacant: 2 }] });
  });
});

describe('會議', () => {
  it('自動編第幾次與名稱，主席預設議長', () => {
    const s = council();
    const r = createSitting(ctx(P(99), s, { canConvene: true, existing: [{ kind: 'regular', term: '第十五屆', status: 'closed', practice: false }] }), { kind: 'regular', date: '2026-12-26' });
    expect(r.ok && sittingName(s, r.sitting)).toBe('第十五屆學生議會第二次常務會議');
    expect(r.ok && r.sitting.chair).toBe(P(1));
    expect(r.ok && r.sitting.time).toBe('12:10');
  });
  it('沒有權限不能建立；委員會召委可以建自己的委員會會議', () => {
    const s = council();
    expect(createSitting(ctx(P(2), s), { kind: 'regular', date: '2026-12-26' })).toMatchObject({ ok: false, status: 403 });
    expect(createSitting(ctx(P(1), s), { kind: 'committee', committee: 'finance', date: '2026-12-26' }).ok).toBe(true);
  });
  it('版本對不上就擋下並回傳最新的內容', () => {
    const settings = council();
    const sec = ctx(P(99), settings, { canConvene: true });
    const c = createSitting(sec, { kind: 'regular', date: '2026-12-26' });
    if (!c.ok) throw new Error();
    const s2 = run(sec, c.sitting, 'council.sitting.update', { baseVersion: 1, patch: { place: '會議室' } });
    const r = applySittingOp(sec, s2, 'council.sitting.update', { baseVersion: 1, patch: { place: '禮堂' } });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(!r.ok && r.latest?.place).toBe('會議室');
  });
  it('有表決的議案不能從議程刪掉，議程編輯也改不到表決', () => {
    const settings = council();
    let { sec, s } = openSitting(settings);
    s = run(sec, s, 'council.vote.open', { itemId: 'i1', question: '照案通過', method: 'hands' });
    const items = s.items.map((i) => ({ ...i, votes: [] }));
    const after = run(sec, s, 'council.sitting.update', { baseVersion: s.version, patch: { items } });
    expect(after.items[0].votes).toHaveLength(1);
    expect(applySittingOp(sec, s, 'council.sitting.update', { baseVersion: s.version, patch: { items: [] } })).toMatchObject({ ok: false });
  });
  it('開會時凍結名單，之後名冊改了不影響', () => {
    const settings = council();
    const { s } = openSitting(settings);
    expect(s.roll).toHaveLength(6);
    expect(quorumStatus({ ...settings, members: [] }, s).total).toBe(6);
  });
  it('還有沒宣告的表決不能散會；散會時沒簽到的記缺席', () => {
    const settings = council();
    let { sec, s } = openSitting(settings);
    s = run(sec, s, 'council.vote.open', { itemId: 'i1', method: 'consent' });
    expect(applySittingOp(sec, s, 'council.sitting.close', {})).toMatchObject({ ok: false });
    s = run(sec, s, 'council.vote.declare', { voteId: s.items[0].votes[0].id });
    s = run(sec, s, 'council.sitting.close', {});
    expect(Object.values(s.attendance).every((a) => a.status === 'absent')).toBe(true);
  });
});

describe('簽到與代理', () => {
  it('本人簽到；請假委託出席的受託人算出席，受託人不限代幾人', () => {
    const settings = council();
    let { s } = openSitting(settings);
    s = run(ctx(P(1), settings), s, 'council.attend.signin', {});
    s = run(ctx(P(2), settings), s, 'council.attend.proxy', { proxy: P(1) });
    s = run(ctx(P(3), settings), s, 'council.attend.proxy', { proxy: P(1) });
    expect(presentList(s, s.roll)).toEqual([P(1), P(2), P(3)]);
    expect(quorumStatus(settings, s)).toMatchObject({ present: 3, need: 3, ok: true });
  });
  it('不能委託給已請假的人或名單外的人；不是議員不能簽到', () => {
    const settings = council();
    let { s } = openSitting(settings);
    s = run(ctx(P(2), settings), s, 'council.attend.proxy', { proxy: P(1) });
    expect(applySittingOp(ctx(P(3), settings), s, 'council.attend.proxy', { proxy: P(2) })).toMatchObject({ ok: false });
    expect(applySittingOp(ctx(P(3), settings), s, 'council.attend.proxy', { proxy: P(50) })).toMatchObject({ ok: false });
    expect(applySittingOp(ctx(P(50), settings), s, 'council.attend.signin', {})).toMatchObject({ ok: false, status: 403 });
  });
  it('人事案與無記名投票不能代理：委託人不算這次表決的出席', () => {
    const settings = council();
    let { sec, s } = openSitting(settings, 'personnel');
    s = run(ctx(P(1), settings), s, 'council.attend.signin', {});
    s = run(ctx(P(2), settings), s, 'council.attend.proxy', { proxy: P(1) });
    s = run(sec, s, 'council.vote.open', { itemId: 'i1', method: 'ballot', phone: true });
    const v = s.items[0].votes[0];
    expect(v.eligible).toEqual([P(1)]);
    expect(applySittingOp(ctx(P(1), settings), s, 'council.vote.cast', { voteId: v.id, choice: 'yes', for: P(2) })).toMatchObject({ ok: false, status: 403 });
    expect(applySittingOp(sec, s, 'council.vote.open', { itemId: 'i1', method: 'hands' })).toMatchObject({ ok: false });
  });
});

describe('表決', () => {
  function withPresent(n: number) {
    const settings = council();
    let { sec, s } = openSitting(settings);
    for (let i = 1; i <= n; i++) s = run(ctx(P(i), settings), s, 'council.attend.signin', {});
    return { settings, sec, s };
  }

  it('手機記名表決：結束前可以改票，以最後一次為準；受託人分開投', () => {
    let { settings, sec, s } = withPresent(3);
    s = run(ctx(P(4), settings), s, 'council.attend.proxy', { proxy: P(1) });
    s = run(sec, s, 'council.vote.open', { itemId: 'i1', question: '照案通過', method: 'rollcall', phone: true });
    const id = s.items[0].votes[0].id;
    s = run(ctx(P(1), settings, { device: 'ed25519:phone' }), s, 'council.vote.cast', { voteId: id, choice: 'no' });
    s = run(ctx(P(1), settings), s, 'council.vote.cast', { voteId: id, choice: 'yes' });
    s = run(ctx(P(1), settings), s, 'council.vote.cast', { voteId: id, choice: 'yes', for: P(4) });
    const v = s.items[0].votes[0];
    expect(v.ballots[P(1)].choice).toBe('yes');
    expect(v.ballots[P(4)]).toMatchObject({ choice: 'yes', by: P(1), source: 'phone' });
    expect(applySittingOp(ctx(P(4), settings), s, 'council.vote.cast', { voteId: id, choice: 'no' })).toMatchObject({ ok: false });
    // 主席端不能改手機投的票，但可以替沒手機的人補登
    expect(applySittingOp(sec, s, 'council.vote.manual', { voteId: id, ballots: { [P(1)]: 'no' } })).toMatchObject({ ok: false });
    s = run(sec, s, 'council.vote.manual', { voteId: id, ballots: { [P(2)]: 'no' } });
    s = run(sec, s, 'council.vote.declare', { voteId: id });
    expect(s.items[0].votes[0].result).toMatchObject({ outcome: 'passed', counts: { yes: 2, no: 1, abstain: 0 }, present: 4 });
    expect(s.items[0].votes[0].result!.text).toBe('照案通過（二讀），經點名表決，出席 4 人，贊成 2 人、反對 1 人、棄權 0 人，通過。');
  });

  it('無記名：不記個人選擇、投了不能改，公開版不列誰投過', () => {
    let { settings, sec, s } = withPresent(4);
    s = run(sec, s, 'council.vote.open', { itemId: 'i1', method: 'ballot', phone: true });
    const id = s.items[0].votes[0].id;
    s = run(ctx(P(1), settings), s, 'council.vote.cast', { voteId: id, choice: 'yes' });
    expect(applySittingOp(ctx(P(1), settings), s, 'council.vote.cast', { voteId: id, choice: 'no' })).toMatchObject({ ok: false });
    const v = s.items[0].votes[0];
    expect(v.ballots).toEqual({});
    expect(v.secretCounts.yes).toBe(1);
    expect(publicSitting(s).items[0].votes[0].voted).toEqual([]);
  });

  it('開始表決後才簽到的人不能投', () => {
    let { settings, sec, s } = withPresent(3);
    s = run(sec, s, 'council.vote.open', { itemId: 'i1', method: 'hands', phone: true });
    s = run(ctx(P(5), settings), s, 'council.attend.signin', {});
    expect(applySittingOp(ctx(P(5), settings), s, 'council.vote.cast', { voteId: s.items[0].votes[0].id, choice: 'yes' })).toMatchObject({ ok: false, status: 403 });
  });

  it('法定人數不足只提醒不擋；門檻照設定算', () => {
    const { settings, s } = withPresent(2);
    const v = { ...base(), eligible: [P(1), P(2)], manual: { yes: 1, no: 0, abstain: 1 } };
    const r = evaluateVote(settings, 'regular', s.roll.length, v);
    expect(r.warnings[0]).toContain('未達法定人數 3 人');
    expect(r.evaluation.kind).toBe('passed');
    // 改成過半數才通過
    const strict = { ...settings, pass: { ...settings.pass, plenary: { ...settings.pass.plenary, n: 1, d: 2 } } };
    expect(evaluateVote(strict, 'regular', 6, { ...v, manual: { yes: 1, no: 0, abstain: 1 } }).evaluation.kind).toBe('failed');
  });

  it('可否同數取決於主席；特殊門檻由主席確認並寫依據', () => {
    let { sec, s } = withPresent(4);
    s = run(sec, s, 'council.vote.open', { itemId: 'i1', method: 'hands' });
    const id = s.items[0].votes[0].id;
    s = run(sec, s, 'council.vote.manual', { voteId: id, counts: { yes: 2, no: 2, abstain: 0 } });
    expect(applySittingOp(sec, s, 'council.vote.declare', { voteId: id })).toMatchObject({ ok: false });
    const yes = run(sec, run(sec, s, 'council.vote.manual', { voteId: id, chairCast: 'yes' }), 'council.vote.declare', { voteId: id });
    expect(yes.items[0].votes[0].result?.outcome).toBe('passed');
    const ov = run(sec, s, 'council.vote.declare', { voteId: id, override: { outcome: 'failed', reason: '修改章程需出席三分之二同意' } });
    expect(ov.items[0].votes[0].result).toMatchObject({ outcome: 'failed', override: '修改章程需出席三分之二同意' });
  });

  it('宣告後不能改票；紀錄可以自行更正，原結果保留', () => {
    let { settings, sec, s } = withPresent(4);
    s = run(sec, s, 'council.sitting.update', { baseVersion: s.version, patch: { recorder: P(6) } });
    s = run(sec, s, 'council.vote.open', { itemId: 'i1', method: 'hands' });
    const id = s.items[0].votes[0].id;
    s = run(sec, s, 'council.vote.manual', { voteId: id, counts: { yes: 3, no: 1, abstain: 0 } });
    s = run(sec, s, 'council.vote.declare', { voteId: id });
    expect(applySittingOp(sec, s, 'council.vote.manual', { voteId: id, counts: { yes: 0, no: 4, abstain: 0 } })).toMatchObject({ ok: false });
    expect(applySittingOp(ctx(P(2), settings), s, 'council.vote.correct', { voteId: id, reason: 'x', outcome: 'failed' })).toMatchObject({ ok: false, status: 403 });
    s = run(ctx(P(6), settings), s, 'council.vote.correct', { voteId: id, reason: '計票錯誤', outcome: 'failed', counts: { yes: 1, no: 3, abstain: 0 } });
    const v = s.items[0].votes[0];
    expect(v.result?.outcome).toBe('passed');
    expect(v.corrections[0]).toMatchObject({ by: P(6), reason: '計票錯誤', result: { outcome: 'failed' } });
    s = run(sec, s, 'council.sitting.close', {});
    // 給人事同意、法案讀會手動帶入：以更正後的為準；練習會議不列
    expect(declaredItems(settings, [s])[0].result.outcome).toBe('failed');
    expect(declaredItems(settings, [{ ...s, practice: true }])).toEqual([]);
  });

  it('放棄還沒宣告的表決：直接刪除', () => {
    let { sec, s } = withPresent(4);
    s = run(sec, s, 'council.vote.open', { itemId: 'i1', method: 'hands' });
    s = run(sec, s, 'council.vote.discard', { voteId: s.items[0].votes[0].id });
    expect(s.items[0].votes).toEqual([]);
  });
});

describe('用學校帳號加入名冊', () => {
  it('要有 email、帳號不能重複；登入的帳號用 email 對上；沒有姓名時顯示帳號', () => {
    const base = banqiaoCouncil(NOW);
    const m = (email: string, id = 'x1') => ({ person: `person:roster:${id}`, name: '', email, committees: [], convenes: [], roles: [], order: 1 });
    expect(cleanSettings({ ...base, members: [m('')] }, base).ok).toBe(false);
    expect(cleanSettings({ ...base, members: [m('a@school.edu.tw'), m('A@school.edu.tw', 'x2')] }, base).ok).toBe(false);
    const r = cleanSettings({ ...base, members: [m('A@school.edu.tw')] }, base);
    if (!r.ok) throw new Error(r.problem);
    expect(r.settings.members[0]).toMatchObject({ name: '', email: 'a@school.edu.tw' });
    expect(memberFor(r.settings, { actor: P(9), email: 'a@School.edu.tw' })?.person).toBe('person:roster:x1');
    expect(memberFor(r.settings, { actor: P(9), email: 'b@school.edu.tw' })).toBeUndefined();
    expect(freezeRoll(r.settings, 'regular')[0].name).toBe('（等本人登入後補上姓名）');
  });
});


function base(): Vote {
  return { id: 'v', question: '', method: 'hands', phone: false, openedAt: NOW, openedBy: P(99), eligible: [], proxies: {}, status: 'open', ballots: {}, secretCounts: { yes: 0, no: 0, abstain: 0 }, voted: [], manual: { yes: 0, no: 0, abstain: 0 }, objection: false, chairCast: '', corrections: [] };
}

describe('人事任命的議員', () => {
  it('加進名冊、卸任拿掉、手動的不動、沒變回 null', () => {
    const s0 = cleanSettings({ members: [{ person: 'person:roster:m1', name: '手動', email: 'm@x.tw', committees: [], convenes: [], roles: [], order: 1 }] }, banqiaoCouncil('2026-12-28T00:00:00Z'));
    if (!s0.ok) throw new Error(s0.problem);
    let n = 0;
    const s1 = mergePersonnel(s0.settings, [{ email: 'P@x.tw', name: '人事' }, { email: 'm@x.tw' }], () => `id${++n}`)!;
    expect(s1.members.map((m) => [m.name, m.source])).toEqual([['手動', 'manual'], ['人事', 'personnel']]);
    expect(s1.members[1]).toMatchObject({ email: 'p@x.tw', order: 2 });
    expect(mergePersonnel(s1, [{ email: 'p@x.tw' }, { email: 'm@x.tw' }], () => 'z')).toBeNull();
    expect(mergePersonnel(s1, [], () => 'z')!.members.map((m) => m.name)).toEqual(['手動']);
  });
});
