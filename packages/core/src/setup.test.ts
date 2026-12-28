import { describe, expect, it } from 'vitest';
import template from '../../../templates/banqiao-2026-10.json';
import { ADMIN_OFFICE, TESTER_OFFICE, withAdmin, withTesting } from './policy';
import type { Policy } from './policy';
import { checkGovOp, deriveGov, hasPower, loginMismatch, rolesOf, SETUP_EXPIRE_DAYS } from './setup';
import type { GovContext, GovRecord, GovRecordType, SetupHolder, Who } from './setup';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-28T04:00:00Z');
const base = withAdmin(template as Policy);
const testing = (days = 90) => withTesting(base, new Date(T0 + days * DAY).toISOString());
const until = new Date(T0 + 200 * DAY).toISOString();
const login = { clientId: 'client-1', hostedDomains: ['bqsh.ntpc.edu.tw'] };

const who = (n: string, name?: string): Who => ({ actor: `person:google:${n}`, email: `${n}@bqsh.ntpc.edu.tw`, ...(name ? { name } : {}) });
const builder = who('builder', '系統設計者');
const president = who('310001', '會長');
const speaker = who('310002', '議長');
const convener = who('310003', '召集委員');
const chair = who('310004', '主委');
const tester = who('310005', '測試');
const admin = who('310006', '管理員');
const student = who('510001', '同學');

const ctx = (nowMs = T0, over: Partial<GovContext> = {}): GovContext => ({ initiators: [builder.email!], login, nowMs, ...over });
const holder = (office: string, w: Who, extra: Partial<SetupHolder> = {}): SetupHolder => ({ office, email: w.email!, name: w.name, ...extra });
const heads = [
  holder('student-union/president', president, { until }),
  holder('council/speaker', speaker, { until }),
  holder('tribunal/convener', convener, { until }),
  holder('election-commission/chair', chair, { until }),
];

/** 照伺服器的做法：先檢查，通過才寫進紀錄 */
function act(records: GovRecord[], type: GovRecordType, body: Record<string, unknown>, w: Who, nowMs = T0, over: Partial<GovContext> = {}): GovRecord[] {
  const s = deriveGov(records, nowMs);
  const problem = checkGovOp(s, type, body, w, ctx(nowMs, over));
  if (problem) throw new Error(problem);
  const recorded = type === 'gov.setup.start' ? { ...body, login, direct: true } : type === 'gov.login.adopt' ? { login: over.login ?? login } : body;
  return [...records, { n: records.length + 1, type, actor: w.actor, email: w.email, name: w.name, at: new Date(nowMs).toISOString(), body: recorded }];
}
/** 2026-12-28 以前的紀錄：送出後要等首長確認（直接寫紀錄，不經過現在的檢查） */
function legacy(records: GovRecord[], type: GovRecordType, body: Record<string, unknown>, w: Who, nowMs = T0): GovRecord[] {
  const recorded = type === 'gov.setup.start' ? { ...body, login } : body;
  return [...records, { n: records.length + 1, type, actor: w.actor, email: w.email, name: w.name, at: new Date(nowMs).toISOString(), body: recorded }];
}
const fails = (records: GovRecord[], type: GovRecordType, body: Record<string, unknown>, w: Who, nowMs = T0, over: Partial<GovContext> = {}) =>
  checkGovOp(deriveGov(records, nowMs), type, body, w, ctx(nowMs, over));

describe('發起啟用', () => {
  it('只有系統設定指定的帳號可以發起', () => {
    expect(fails([], 'gov.setup.start', { policy: base, holders: heads }, student)).toBe('只有系統設定指定的帳號可以發起啟用');
    expect(fails([], 'gov.setup.start', { policy: base, holders: heads }, builder, T0, { initiators: [] })).toBe('只有系統設定指定的帳號可以發起啟用');
    const r = act([], 'gov.setup.start', { policy: base, holders: heads }, builder);
    const s = deriveGov(r, T0);
    // 送出就生效，不用首長確認（使用者 2026-12-28）
    expect(s.status).toBe('active');
    expect(s.activeAt).toBe(new Date(T0).toISOString());
    expect(s.endorsers).toEqual([]);
    expect(s.login).toEqual(login);
    expect(s.personnel.tenures.map((x) => x.email)).toEqual(heads.map((h) => h.email));
    expect(fails(r, 'gov.setup.confirm', { epoch: 1 }, president)).toBe('啟用名單送出就生效，不需要確認');
    expect(fails(r, 'gov.setup.reject', { epoch: 1, reason: '錯了' }, president)).toBe('啟用名單送出就生效，不能退回；要重來請停用');
  });

  it('不用填滿所有首長，但至少要有一位首長或測試人員（之後才有人能背書）', () => {
    expect(fails([], 'gov.setup.start', { policy: base, holders: [heads[0]] }, builder)).toBeNull();
    expect(fails([], 'gov.setup.start', { policy: base, holders: [holder(ADMIN_OFFICE, admin)] }, builder)).toBe('名單上至少要有一位機關首長（或測試階段的測試人員），之後的任免才有人能背書');
    expect(fails([], 'gov.setup.start', { policy: testing(), holders: [holder(TESTER_OFFICE, tester)] }, builder)).toBeNull();
  });

  it('檢查名單內容', () => {
    const bad = (holders: SetupHolder[], policy: Policy = base) => fails([], 'gov.setup.start', { policy, holders }, builder);
    expect(bad([holder('council/nope', speaker)])).toBe('名單上有不存在的職位');
    expect(bad([{ ...heads[0], email: 'Upper@BQSH.ntpc.edu.tw' }])).toContain('email 格式不正確');
    expect(bad([heads[0], heads[0]])).toContain('重複');
    expect(bad([heads[0], holder('student-union/president', speaker, { until })])).toContain('只有 1 席');
    expect(bad([heads[0], holder(TESTER_OFFICE, tester)])).toBe('名單上有不存在的職位');
    expect(bad([holder('student-union/president', president, { until: new Date(T0 - DAY).toISOString() })])).toContain('任期屆滿日要在今天之後');
    expect(bad(heads, withTesting(base, new Date(T0 - DAY).toISOString()))).toBe('測試階段的結束日要在今天之後');
  });

  it('已經啟用（或舊紀錄還在等確認）時不能再發起', () => {
    const r = act([], 'gov.setup.start', { policy: base, holders: heads }, builder);
    expect(fails(r, 'gov.setup.start', { policy: base, holders: heads }, builder)).toBe('網站已經啟用；要重來請先停用');
    const old = legacy([], 'gov.setup.start', { policy: base, holders: heads }, builder);
    expect(fails(old, 'gov.setup.start', { policy: base, holders: heads }, builder)).toBe('已經有一份等待確認的啟用名單');
  });
});

describe('舊紀錄：等首長確認的名單照當時規則重算', () => {
  const act = legacy;
  it('名單上要確認的人都確認後生效', () => {
    let r = act([], 'gov.setup.start', { policy: base, holders: [...heads, holder(ADMIN_OFFICE, admin)] }, builder);
    expect(fails(r, 'gov.setup.confirm', { epoch: 1 }, admin)).toBe('你不在這份名單要確認的人裡面');
    expect(fails(r, 'gov.setup.confirm', { epoch: 2 }, president)).toBe('這份啟用名單已經換過，請重新整理');
    for (const h of [president, speaker, convener]) r = act(r, 'gov.setup.confirm', { epoch: 1 }, h);
    expect(fails(r, 'gov.setup.confirm', { epoch: 1 }, president)).toBe('你已經確認過了');
    expect(deriveGov(r, T0).status).toBe('pending');
    r = act(r, 'gov.setup.confirm', { epoch: 1 }, chair, T0 + DAY);
    const s = deriveGov(r, T0 + DAY);
    expect(s.status).toBe('active');
    expect(s.activeAt).toBe(new Date(T0 + DAY).toISOString());
  });

  it('發起的人也是名單上的首長時，送出就算確認；只有他一位時立即生效', () => {
    const r = act([], 'gov.setup.start', { policy: base, holders: [holder('student-union/president', builder, { until })] }, builder);
    expect(deriveGov(r, T0).status).toBe('active');
  });

  it('退回要寫理由，名單作廢、留在歷史裡', () => {
    let r = act([], 'gov.setup.start', { policy: base, holders: heads }, builder);
    expect(fails(r, 'gov.setup.reject', { epoch: 1, reason: ' ' }, speaker)).toBe('請寫退回的理由');
    expect(fails(r, 'gov.setup.reject', { epoch: 1, reason: '錯了' }, student)).toBe('只有名單上要確認的人可以退回');
    r = act(r, 'gov.setup.reject', { epoch: 1, reason: '議長的 email 打錯' }, speaker);
    const s = deriveGov(r, T0);
    expect(s.status).toBe('none');
    expect(s.history).toEqual([expect.objectContaining({ epoch: 1, outcome: 'rejected', reason: '議長的 email 打錯', wasActive: false })]);
    // 修改後重新送出是第 2 次
    r = act(r, 'gov.setup.start', { policy: base, holders: heads }, builder);
    expect(deriveGov(r, T0).epoch).toBe(2);
  });

  it('14 天內沒有全部確認就作廢', () => {
    let r = act([], 'gov.setup.start', { policy: base, holders: heads }, builder);
    r = act(r, 'gov.setup.confirm', { epoch: 1 }, president, T0 + 3 * DAY);
    const late = T0 + SETUP_EXPIRE_DAYS * DAY;
    expect(deriveGov(r, late - 1).status).toBe('pending');
    const s = deriveGov(r, late);
    expect(s.status).toBe('none');
    expect(s.history[0]).toMatchObject({ outcome: 'expired', endedAt: new Date(late).toISOString() });
    expect(fails(r, 'gov.setup.confirm', { epoch: 1 }, speaker, late)).toBe('啟用名單送出就生效，不需要確認');
    expect(fails(r, 'gov.setup.start', { policy: base, holders: heads }, builder, late)).toBeNull();
  });
});

describe('停用（封存）', () => {
  const activeWith = (policy: Policy, holders: SetupHolder[]) => act([], 'gov.setup.start', { policy, holders }, builder);

  it('舊紀錄還沒生效時只有發起的人可以停用', () => {
    const r = legacy([], 'gov.setup.start', { policy: base, holders: heads }, builder);
    expect(fails(r, 'gov.setup.reset', { epoch: 1 }, president)).toBe('帳本還沒生效時，只有發起的人可以停用');
    expect(deriveGov(act(r, 'gov.setup.reset', { epoch: 1 }, builder), T0).history[0]).toMatchObject({ outcome: 'reset', wasActive: false });
  });

  it('生效後只有測試階段內的測試人員或首長可以停用；紀錄都還在', () => {
    const r = activeWith(testing(30), [...heads, holder(TESTER_OFFICE, tester)]);
    expect(fails(r, 'gov.setup.reset', { epoch: 1 }, student)).toBe('只有測試人員或機關首長可以停用');
    expect(fails(r, 'gov.setup.reset', { epoch: 1 }, tester, T0 + 31 * DAY)).toBe('測試階段結束後，停用要學生議會議長、學生會會長都同意');
    const r2 = act(r, 'gov.setup.reset', { epoch: 1, reason: '重新設定' }, tester);
    const s = deriveGov(r2, T0);
    expect(s.status).toBe('none');
    expect(s.history[0]).toMatchObject({ outcome: 'reset', wasActive: true, reason: '重新設定' });
    expect(r2.length).toBe(r.length + 1);
  });

  it('沒有測試階段的網站生效後，停用要議長與學生會長都同意（詳見 amend.test.ts）', () => {
    const r = activeWith(base, heads);
    expect(fails(r, 'gov.setup.reset', { epoch: 1 }, convener)).toBe('測試階段結束後，停用要學生議會議長、學生會會長都同意');
    expect(deriveGov(act(r, 'gov.setup.reset', { epoch: 1 }, president), T0).status).toBe('active');
  });
});

describe('職位與權限', () => {
  it('用 email 對上名單；任期滿了、還沒有人接任時是看守', () => {
    const r = act([], 'gov.setup.start', { policy: base, holders: [heads[0], holder(ADMIN_OFFICE, admin)] }, builder);
    const s = deriveGov(r, T0);
    const p = rolesOf(s, president.email, T0);
    expect(p.active).toBe(true);
    expect(p.offices.map((o) => o.label)).toEqual(['學生會會長']);
    expect(hasPower(p, 'doc.send', 'student-union')).toBe(true);
    expect(hasPower(p, 'doc.send', 'council')).toBe(false);
    expect(rolesOf(s, 'ADMIN' + admin.email!.slice(5), T0).admin).toBe(false);
    expect(rolesOf(s, admin.email, T0)).toMatchObject({ admin: true });
    expect(hasPower(rolesOf(s, admin.email, T0), 'meeting.convene', 'council')).toBe(true);
    const later = rolesOf(s, president.email, Date.parse(until));
    expect(later.offices).toEqual([expect.objectContaining({ office: 'student-union/president', caretaker: true })]);
    expect(hasPower(later, 'doc.receive', 'student-union')).toBe(true);
    expect(hasPower(later, 'notice.publish', 'student-union')).toBe(false);
    expect(rolesOf(s, student.email, T0)).toMatchObject({ active: true, offices: [], tester: false, admin: false });
  });

  it('還沒生效時誰都沒有職位', () => {
    const r = legacy([], 'gov.setup.start', { policy: base, holders: heads }, builder);
    expect(rolesOf(deriveGov(r, T0), president.email, T0)).toMatchObject({ active: false, offices: [] });
  });

  it('機關帳號：用那個 email 登入就擔任', () => {
    const policy: Policy = { ...base, offices: [...base.offices, { id: 'council/account', organ: 'council', name: '機關帳號', powers: ['doc.send', 'doc.receive'], appointBy: [], account: 'council@gmail.com' }] };
    const r = act([], 'gov.setup.start', { policy, holders: [holder('student-union/president', builder, { until })] }, builder);
    const roles = rolesOf(deriveGov(r, T0), 'council@gmail.com', T0);
    expect(roles.offices.map((o) => o.office)).toEqual(['council/account']);
  });
});

describe('測試階段', () => {
  const r0 = () => {
    const r = act([], 'gov.setup.start', { policy: testing(30), holders: [heads[0], holder(TESTER_OFFICE, tester)] }, builder);
    return r;
  };

  it('測試人員在結束日前有所有權限，之後自動失效', () => {
    const s = deriveGov(r0(), T0);
    expect(rolesOf(s, tester.email, T0).tester).toBe(true);
    expect(hasPower(rolesOf(s, tester.email, T0), 'election.run')).toBe(true);
    expect(rolesOf(s, tester.email, T0 + 30 * DAY)).toMatchObject({ tester: false, offices: [] });
  });

  it('測試人員、管理員、首長可以延長或縮短，不用背書；結束後就不能再調整', () => {
    let r = r0();
    expect(fails(r, 'gov.testing.set', { until: new Date(T0 + 60 * DAY).toISOString() }, student)).toBe('只有測試人員、管理員或機關首長可以調整測試階段');
    expect(fails(r, 'gov.testing.set', { until: new Date(T0 - DAY).toISOString() }, tester)).toBe('結束時間不能早於現在');
    r = act(r, 'gov.testing.set', { until: new Date(T0 + 60 * DAY).toISOString() }, tester);
    expect(rolesOf(deriveGov(r, T0 + 45 * DAY), tester.email, T0 + 45 * DAY).tester).toBe(true);
    r = act(r, 'gov.testing.set', { until: new Date(T0 + DAY).toISOString() }, president);
    const after = T0 + 2 * DAY;
    expect(rolesOf(deriveGov(r, after), tester.email, after).tester).toBe(false);
    expect(fails(r, 'gov.testing.set', { until: new Date(T0 + 90 * DAY).toISOString() }, president, after)).toBe('測試階段已經結束，不能再調整');
  });
});

describe('登入設定', () => {
  it('部署設定換了 Google 用戶端：首長直接採用，不用背書', () => {
    let r = act([], 'gov.setup.start', { policy: base, holders: [holder('student-union/president', builder, { until })] }, builder);
    const next = { clientId: 'client-2', hostedDomains: ['bqsh.ntpc.edu.tw'] };
    expect(loginMismatch(deriveGov(r, T0), login)).toBe(false);
    expect(fails(r, 'gov.login.adopt', {}, builder)).toBe('登入設定沒有變更');
    expect(loginMismatch(deriveGov(r, T0), next)).toBe(true);
    expect(fails(r, 'gov.login.adopt', {}, student, T0, { login: next })).toBe('只有測試人員、管理員或機關首長可以採用新的登入設定');
    r = act(r, 'gov.login.adopt', {}, builder, T0, { login: next });
    expect(deriveGov(r, T0).login).toEqual(next);
  });
});
