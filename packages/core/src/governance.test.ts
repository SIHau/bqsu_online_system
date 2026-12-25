import { describe, expect, it } from 'vitest';
import policyJson from '../../../templates/banqiao-2026-10.json';
import {
  appendGovEvent,
  createGenesis,
  deriveGovernance,
  generateKeyPair,
  holdersAt,
  localActorOf,
  mergeLedger,
  policyProblems,
  powersAt,
  rolesAt,
  withTesting,
  TESTER_OFFICE,
  ADMIN_OFFICE,
  testerAt,
  withAdmin,
  organNames,
} from './index';
import type { GovCheck, KeyPair, Ledger, Policy } from './index';

const last = (xs: GovCheck[], n = 1) => xs[xs.length - n];

const policy = policyJson as Policy;
const person = () => {
  const key = generateKeyPair();
  return { key, actor: localActorOf(key.id) };
};
const president = person();
const speaker = person();
const convener = person();
const chair = person();
const clerk = person();
const deputy = person();

const T = (h: number) => `2026-10-14T${String(h).padStart(2, '0')}:00:00+08:00`;
const TERM = '2027-07-31T23:59:59+08:00';

function genesis(): Ledger {
  let l = createGenesis(
    policy,
    [
      { office: 'student-union/president', person: president.actor, until: TERM },
      { office: 'council/speaker', person: speaker.actor, until: '2027-01-31T23:59:59+08:00' },
      { office: 'tribunal/convener', person: convener.actor, until: TERM },
      { office: 'election-commission/chair', person: chair.actor, until: TERM },
    ],
    president.actor,
    president.key,
    T(8),
  );
  for (const [p, h] of [
    [speaker, 9],
    [convener, 9],
    [chair, 10],
  ] as const)
    l = appendGovEvent(l, { type: 'gov.endorse', actor: p.actor, claimedAt: T(h) }, p.key);
  return l;
}

const gov = (l: Ledger, type: Parameters<typeof appendGovEvent>[1]['type'], p: { key: KeyPair; actor: string }, at: string, body = {}) =>
  appendGovEvent(l, { type, actor: p.actor, claimedAt: at, body }, p.key);

describe('板中學聯會 Policy', () => {
  it('Policy 自洽', () => {
    expect(policyProblems(policy)).toEqual([]);
  });
});

describe('治理帳本', () => {
  it('啟用要等所有首長確認才生效', () => {
    const l = createGenesis(policy, [{ office: 'student-union/president', person: president.actor, until: TERM }, { office: 'council/speaker', person: speaker.actor, until: TERM }], president.actor, president.key, T(8));
    const d = deriveGovernance(l);
    expect(d.active).toBe(false);
    expect(d.awaitingEndorsement).toEqual([{ office: 'council/speaker', person: speaker.actor }]);
    expect(rolesAt(d, president.actor, T(12))).toEqual([]);
    const d2 = deriveGovernance(gov(l, 'gov.endorse', speaker, T(9)));
    expect(d2.active).toBe(true);
    expect(d2.activeAt).toBe(T(9));
    expect(rolesAt(d2, president.actor, T(12))).toEqual([{ office: 'student-union/president', caretaker: false, until: TERM }]);
  });

  it('不在名單上的人不能確認或發起啟用', () => {
    const l = createGenesis(policy, [{ office: 'student-union/president', person: president.actor, until: TERM }], clerk.actor, clerk.key, T(8));
    expect(deriveGovernance(l).events[0].problem).toMatch('啟用事件必須由名單上的機關首長簽署');
    const l2 = gov(genesis(), 'gov.endorse', clerk, T(11));
    expect(last(deriveGovernance(l2).events)?.problem).toMatch('只有啟用名單上的機關首長可以確認');
  });

  it('會長直接任命收發文承辦人；任期以外沒有職位', () => {
    let l = gov(genesis(), 'gov.appoint', president, T(11), { office: 'student-union/clerk', person: clerk.actor });
    const d = deriveGovernance(l);
    expect(d.events.every((c) => c.valid)).toBe(true);
    expect(powersAt(policy, d, clerk.actor, 'student-union/clerk', T(12))).toEqual(['doc.send', 'doc.receive', 'petition.handle']);
    expect(powersAt(policy, d, clerk.actor, 'student-union/clerk', T(10))).toEqual([]);
    // 辭職只能本人
    l = gov(l, 'gov.resign', president, T(13), { office: 'student-union/clerk' });
    expect(last(deriveGovernance(l).events)?.problem).toMatch('辭職只能由本人簽署');
    l = gov(l, 'gov.resign', clerk, T(14), { office: 'student-union/clerk' });
    const d2 = deriveGovernance(l);
    expect(rolesAt(d2, clerk.actor, T(15))).toEqual([]);
    expect(d2.tenures.find((x) => x.person === clerk.actor)?.ended?.reason).toBe('辭職');
  });

  it('沒有任命權的人任命無效，但不影響後面的事件', () => {
    let l = gov(genesis(), 'gov.appoint', clerk, T(11), { office: 'student-union/clerk', person: clerk.actor });
    l = gov(l, 'gov.appoint', president, T(12), { office: 'student-union/clerk', person: clerk.actor });
    const d = deriveGovernance(l);
    expect(last(d.events, 2)?.problem).toBe('只有學生會會長可以任命學生會收發文承辦人');
    expect(last(d.events)?.valid).toBe(true);
  });

  it('副議長要議長提名、議會同意後才生效', () => {
    let l = gov(genesis(), 'gov.appoint', speaker, T(11), { office: 'council/deputy-speaker', person: deputy.actor, until: TERM });
    const appointment = last(deriveGovernance(l).events)!;
    expect(appointment.pending).toBe(true);
    expect(rolesAt(deriveGovernance(l), deputy.actor, T(12))).toEqual([]);
    l = gov(l, 'gov.consent', speaker, T(12), { appointment: appointment.id });
    expect(last(deriveGovernance(l).events)?.problem).toBe('同意必須寫明依據的會議決議（body.resolution）');
    l = gov(l, 'gov.consent', speaker, T(13), { appointment: appointment.id, resolution: '第十五屆第三次常會同意' });
    const d = deriveGovernance(l);
    expect(last(d.events)?.valid).toBe(true);
    expect(rolesAt(d, deputy.actor, T(14))).toEqual([{ office: 'council/deputy-speaker', caretaker: false, until: TERM }]);
    expect(rolesAt(d, deputy.actor, T(12))).toEqual([]);
  });

  it('任期屆滿後只剩看守權限，繼任者生效時結束看守', () => {
    const l = genesis();
    const d = deriveGovernance(l);
    const after = '2027-02-10T10:00:00+08:00';
    expect(powersAt(policy, d, speaker.actor, 'council/speaker', after)).toEqual(['doc.receive']);
    const next = person();
    const l2 = gov(l, 'gov.appoint', speaker, after, { office: 'council/speaker', person: next.actor, until: TERM });
    // 看守中的議長不能主持改選宣告（非看守才有任命權），改由秘書長宣告
    expect(last(deriveGovernance(l2).events)?.problem).toMatch('可以任命學生議會議長');
  });

  it('免職要有權者並附理由', () => {
    let l = gov(genesis(), 'gov.dismiss', convener, T(11), { office: 'student-union/president', person: president.actor });
    expect(last(deriveGovernance(l).events)?.problem).toBe('免職必須附理由（body.reason）');
    l = gov(l, 'gov.dismiss', convener, T(12), { office: 'student-union/president', person: president.actor, reason: '彈劾案成立' });
    const d = deriveGovernance(l);
    expect(rolesAt(d, president.actor, T(13))).toEqual([]);
    expect(holdersAt(policy, d, T(13)).map((h) => h.office.id)).not.toContain('student-union/president');
  });

  it('合併兩份帳本', () => {
    const base = genesis();
    const a = gov(base, 'gov.appoint', president, T(11), { office: 'student-union/clerk', person: clerk.actor });
    const b = gov(base, 'gov.appoint', speaker, T(11), { office: 'council/deputy-speaker', person: deputy.actor, until: TERM });
    expect(mergeLedger(a, b).events.length).toBe(base.events.length + 2);
    expect(() => mergeLedger(a, { policy: { ...policy, version: 'x' }, events: [] })).toThrow('Policy 不同');
  });
});


describe('測試人員', () => {
  const END = '2026-10-20T00:00:00+08:00';
  const tp = withTesting(policy, END);
  const tester = person();
  const ledger = () => {
    let l = createGenesis(
      tp,
      [
        { office: 'student-union/president', person: president.actor, until: TERM },
        { office: 'council/speaker', person: speaker.actor, until: TERM },
        { office: 'tribunal/convener', person: convener.actor, until: TERM },
        { office: 'election-commission/chair', person: chair.actor, until: TERM },
        { office: TESTER_OFFICE, person: tester.actor },
      ],
      president.actor,
      president.key,
      T(8),
    );
    for (const p of [speaker, convener, chair]) l = appendGovEvent(l, { type: 'gov.endorse', actor: p.actor, claimedAt: T(9) }, p.key);
    return l;
  };

  it('Policy 自洽；沒有測試階段的 Policy 不能有測試人員', () => {
    expect(policyProblems(tp)).toEqual([]);
    expect(policyProblems({ ...tp, testing: undefined }).join()).toMatch('測試階段');
  });

  it('測試階段內可以行使任何職位的權限，結束後自動失效', () => {
    let l = gov(ledger(), 'gov.appoint', tester, T(11), { office: 'council/clerk', person: clerk.actor });
    l = gov(l, 'gov.appoint', tester, '2026-10-21T08:00:00+08:00', { office: 'student-union/clerk', person: deputy.actor });
    const d = deriveGovernance(l);
    expect(d.events.at(-2)?.valid).toBe(true);
    expect(d.events.at(-1)?.problem).toMatch('只有');
    expect(testerAt(tp, d, tester.actor, T(12))).toBe(true);
    expect(testerAt(tp, d, tester.actor, '2026-10-21T08:00:00+08:00')).toBe(false);
    expect(powersAt(tp, d, tester.actor, 'council/speaker', T(12))).toEqual(['doc.send', 'doc.receive', 'meeting.convene', 'notice.publish']);
    expect(powersAt(tp, d, tester.actor, 'council/speaker', '2026-10-21T08:00:00+08:00')).toEqual([]);
  });


  it('測試階段可以只有測試人員：一位測試人員簽署就立即生效', () => {
    const l = createGenesis(tp, [{ office: TESTER_OFFICE, person: tester.actor }], tester.actor, tester.key, T(8));
    const d = deriveGovernance(l);
    expect(d.events[0].valid).toBe(true);
    expect(d.active).toBe(true);
    expect(testerAt(tp, d, tester.actor, T(9))).toBe(true);
    // 測試人員之後可以任命任何職位
    const l2 = gov(l, 'gov.appoint', tester, T(10), { office: 'council/speaker', person: speaker.actor, until: TERM });
    expect(deriveGovernance(l2).events.at(-1)?.valid).toBe(true);
  });

  it('兩位測試人員都要確認；測試階段外不能只有測試人員', () => {
    const other = person();
    let l = createGenesis(tp, [{ office: TESTER_OFFICE, person: tester.actor }, { office: TESTER_OFFICE, person: other.actor }], tester.actor, tester.key, T(8));
    expect(deriveGovernance(l).active).toBe(false);
    expect(deriveGovernance(l).awaitingEndorsement).toEqual([{ office: TESTER_OFFICE, person: other.actor }]);
    l = appendGovEvent(l, { type: 'gov.endorse', actor: other.actor, claimedAt: T(9) }, other.key);
    expect(deriveGovernance(l).active).toBe(true);
    const late = createGenesis(tp, [{ office: TESTER_OFFICE, person: tester.actor }], tester.actor, tester.key, '2026-10-21T08:00:00+08:00');
    expect(deriveGovernance(late).events[0].problem).toMatch('至少要有一位機關首長');
  });

  it('只有一位首長時，首長簽署就立即生效', () => {
    const l = createGenesis(policy, [{ office: 'student-union/president', person: president.actor, until: TERM }], president.actor, president.key, T(8));
    expect(deriveGovernance(l).active).toBe(true);
  });
});

describe('管理員、管理任免、增刪職務與首長背書', () => {
  const ap = withAdmin(policy);
  const admin = person();
  const ledger = () => {
    let l = createGenesis(
      ap,
      [
        { office: 'student-union/president', person: president.actor, until: TERM },
        { office: 'council/speaker', person: speaker.actor, until: TERM },
        { office: 'tribunal/convener', person: convener.actor, until: TERM },
        { office: 'election-commission/chair', person: chair.actor, until: TERM },
        { office: ADMIN_OFFICE, person: admin.actor },
      ],
      president.actor,
      president.key,
      T(8),
    );
    for (const p of [speaker, convener, chair]) l = appendGovEvent(l, { type: 'gov.endorse', actor: p.actor, claimedAt: T(9) }, p.key);
    return l;
  };

  it('Policy 自洽；管理員擁有所有權限', () => {
    expect(policyProblems(ap)).toEqual([]);
    const d = deriveGovernance(ledger());
    expect(d.active).toBe(true);
    expect(powersAt(d.policy, d, admin.actor, ADMIN_OFFICE, T(10))).toContain('office.manage');
  });

  it('管理員的任命要等所屬機關首長背書才生效', () => {
    let l = gov(ledger(), 'gov.appoint', admin, T(10), { office: 'council/clerk', person: clerk.actor });
    let d = deriveGovernance(l);
    expect(last(d.events)).toMatchObject({ valid: true, pending: true });
    expect(d.awaitingCountersign).toMatchObject([{ type: 'gov.appoint', office: 'council/clerk', organ: 'council' }]);
    expect(rolesAt(d, clerk.actor, T(11))).toEqual([]);
    const id = last(d.events).id;
    // 別的機關首長不能替議會背書
    l = gov(l, 'gov.countersign', president, T(11), { event: id });
    expect(last(deriveGovernance(l).events).problem).toMatch('學生議會的機關首長');
    l = gov(l, 'gov.countersign', speaker, T(12), { event: id });
    d = deriveGovernance(l);
    expect(last(d.events).valid).toBe(true);
    expect(d.awaitingCountersign).toEqual([]);
    expect(rolesAt(d, clerk.actor, T(13)).map((r) => r.office)).toEqual(['council/clerk']);
  });

  it('有「管理任免」的職位不受各職位任命者的限制；沒有背書設定就直接生效', () => {
    const p = { ...ap, offices: ap.offices.map((o) => (o.id === ADMIN_OFFICE ? { ...o, endorse: undefined } : o)) };
    let l = createGenesis(p, [{ office: 'student-union/president', person: president.actor, until: TERM }, { office: ADMIN_OFFICE, person: admin.actor }], president.actor, president.key, T(8));
    l = gov(l, 'gov.appoint', admin, T(10), { office: 'tribunal/secretary-general', person: clerk.actor });
    expect(rolesAt(deriveGovernance(l), clerk.actor, T(11)).map((r) => r.office)).toEqual(['tribunal/secretary-general']);
    // 議長沒有管理任免，仍只能任命自己機關規定的職位
    l = gov(l, 'gov.appoint', speaker, T(12), { office: 'tribunal/member', person: deputy.actor });
    expect(last(deriveGovernance(l).events).valid).toBe(false);
  });

  it('增刪職務：新增、修改、裁撤職位；機關可以改名', () => {
    const p = { ...ap, offices: ap.offices.map((o) => (o.id === ADMIN_OFFICE ? { ...o, endorse: undefined } : o)) };
    let l = createGenesis(p, [{ office: 'student-union/president', person: president.actor, until: TERM }, { office: ADMIN_OFFICE, person: admin.actor }], president.actor, president.key, T(8));
    const office = { id: 'student-union/pr', organ: 'student-union', name: '公關部長', powers: ['meeting.attend'], appointBy: ['student-union/president'] };
    l = gov(l, 'gov.amend', admin, T(10), { op: 'office', office });
    l = gov(l, 'gov.appoint', president, T(11), { office: office.id, person: clerk.actor });
    let d = deriveGovernance(l);
    expect(d.policy.offices.find((o) => o.id === office.id)?.name).toBe('公關部長');
    expect(rolesAt(d, clerk.actor, T(12)).map((r) => r.office)).toEqual([office.id]);
    expect(d.policy).not.toEqual(l.policy);

    l = gov(l, 'gov.amend', admin, T(13), { op: 'abolish', office: office.id });
    d = deriveGovernance(l);
    expect(rolesAt(d, clerk.actor, T(14))).toEqual([]);
    expect(d.policy.offices.find((o) => o.id === office.id)?.abolished).toBe(T(13));

    // 機關改名：舊名稱留在 formerNames，名稱含機關名的職位跟著改
    l = gov(l, 'gov.amend', admin, T(15), { op: 'organ', organ: { id: 'student-union', name: '學生自治會' } });
    d = deriveGovernance(l);
    expect(last(d.events).valid).toBe(true);
    const su = d.policy.organs.find((o) => o.id === 'student-union')!;
    expect(su).toMatchObject({ name: '學生自治會', formerNames: [{ name: '學生會', until: T(15) }] });
    expect(d.policy.offices.find((o) => o.id === 'student-union/president')?.name).toBe('學生自治會會長');
    expect(organNames(su, T(14))).toEqual(['學生會']);
    expect(organNames(su, T(16))).toEqual(['學生會', '學生自治會']);
    // 任期不受改名影響
    expect(rolesAt(d, president.actor, T(16)).map((r) => r.office)).toContain('student-union/president');
    // 不能跟別的機關同名
    l = gov(l, 'gov.amend', admin, T(16), { op: 'organ', organ: { id: 'council', name: '學生自治會' } });
    expect(last(deriveGovernance(l).events).problem).toMatch('名稱重複');
    // 議長沒有增刪職務權限
    l = gov(l, 'gov.amend', speaker, T(17), { op: 'organ', organ: { id: 'club', name: '社團聯合會' } });
    expect(last(deriveGovernance(l).events).problem).toMatch('增刪職務');
  });


  it('測試階段結束後，測試人員職位沒有任何權限', () => {
    const tp = withTesting(policy, '2026-10-20T00:00:00+08:00');
    const tester = person();
    const l = createGenesis(tp, [{ office: TESTER_OFFICE, person: tester.actor }], tester.actor, tester.key, T(8));
    const d = deriveGovernance(l);
    expect(powersAt(d.policy, d, tester.actor, TESTER_OFFICE, T(9))).toContain('personnel.manage');
    expect(powersAt(d.policy, d, tester.actor, TESTER_OFFICE, '2026-10-21T08:00:00+08:00')).toEqual([]);
  });
});
