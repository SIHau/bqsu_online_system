import { describe, expect, it } from 'vitest';
import template from '../../../templates/banqiao-2026-10.json';
import { ADMIN_OFFICE, POWERS, TESTER_OFFICE, withAdmin, withTesting } from './policy';
import type { Office, Policy } from './policy';
import { checkGovOp, deriveGov, hasPower, rolesOf } from './setup';
import type { GovContext, GovRecord, GovRecordType, SetupHolder, Who } from './setup';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-28T04:00:00Z');
const base = withAdmin(template as Policy);
const until = new Date(T0 + 200 * DAY).toISOString();
const login = { clientId: 'client-1', hostedDomains: ['bqsh.ntpc.edu.tw'] };

const who = (n: string, name?: string): Who => ({ actor: `person:google:${n}`, email: `${n}@bqsh.ntpc.edu.tw`, ...(name ? { name } : {}) });
const builder = who('builder', '系統設計者');
const president = who('310001', '會長');
const speaker = who('310002', '議長');
const convener = who('310003', '召集委員');
const chair = who('310004', '主委');
const admin = who('310006', '管理員');
const tester = who('310005', '測試');
const a = who('410001', '甲');
const b = who('410002', '乙');
const c = who('410003', '丙');
const d = who('410004', '丁');
const student = who('510001', '同學');

const ctx = (nowMs: number): GovContext => ({ initiators: [builder.email!], login, nowMs });
const holder = (office: string, w: Who, extra: Partial<SetupHolder> = {}): SetupHolder => ({ office, email: w.email!, name: w.name, ...extra });

function act(records: GovRecord[], type: GovRecordType, body: Record<string, unknown>, w: Who, nowMs = T0): GovRecord[] {
  const problem = checkGovOp(deriveGov(records, nowMs), type, body, w, ctx(nowMs));
  if (problem) throw new Error(problem);
  const recorded = type === 'gov.setup.start' ? { ...body, login, direct: true } : body;
  return [...records, { n: records.length + 1, type, actor: w.actor, email: w.email, name: w.name, at: new Date(nowMs).toISOString(), body: recorded }];
}
const fails = (records: GovRecord[], type: GovRecordType, body: Record<string, unknown>, w: Who, nowMs = T0) => checkGovOp(deriveGov(records, nowMs), type, body, w, ctx(nowMs));
const offices = (records: GovRecord[], w: Who, t = T0) => rolesOf(deriveGov(records, t), w.email, t).offices.map((o) => o.office);
const pending = (records: GovRecord[], t = T0) => deriveGov(records, t).personnel.pending;

/** 啟用：四位首長加管理員 */
const start = (policy: Policy = base, extra: SetupHolder[] = []) =>
  act(
    [],
    'gov.setup.start',
    {
      policy,
      holders: [
        holder('student-union/president', president, { until }),
        holder('council/speaker', speaker, { until }),
        holder('tribunal/convener', convener, { until }),
        holder('election-commission/chair', chair, { until }),
        holder(ADMIN_OFFICE, admin),
        ...extra,
      ],
    },
    builder,
  );

const appoint = (office: string, w: Who, extra: Record<string, unknown> = {}) => ({ office, email: w.email, name: w.name, ...extra });

describe('任命', () => {
  it('法定的任命者直接任命，對方不用先登入過', () => {
    const r = act(start(), 'gov.appoint', appoint('student-union/clerk', a, { basis: '學生會令' }), president);
    expect(offices(r, a)).toEqual(['student-union/clerk']);
    expect(deriveGov(r, T0).personnel.tenures.at(-1)).toMatchObject({ email: a.email, basis: '學生會令', from: new Date(T0).toISOString() });
    expect(deriveGov(r, T0).personnel.tenures.at(-1)!.proxy).toBeUndefined();
  });

  it('不是法定任命者、也沒有「管理任免」的人不能任命', () => {
    expect(fails(start(), 'gov.appoint', appoint('student-union/clerk', a), speaker)).toBe('只有學生會會長可以任命學生會收發文承辦人');
    expect(fails(start(), 'gov.appoint', appoint('student-union/clerk', a), student)).toBe('只有學生會會長可以任命學生會收發文承辦人');
  });

  it('檢查內容：email、任期必填、職位存在、機關帳號不用任命', () => {
    const r = start();
    expect(fails(r, 'gov.appoint', { office: 'student-union/clerk', email: 'A@x.edu.tw' }, president)).toBe('請填被任命者的學校 email（小寫）');
    expect(fails(r, 'gov.appoint', { office: 'nope/x', email: a.email }, president)).toBe('職位不存在');
    expect(fails(r, 'gov.appoint', appoint('student-union/clerk', a, { until: new Date(T0 - DAY).toISOString() }), president)).toBe('任期屆滿日要在今天之後');
    const acct: Office = { id: 'council/account', organ: 'council', name: '機關帳號', powers: ['doc.send'], appointBy: ['council/speaker'], account: 'council@gmail.com' };
    const r2 = start({ ...base, offices: [...base.offices, acct] });
    expect(fails(r2, 'gov.appoint', appoint('council/account', a), speaker)).toBe('學生議會機關帳號是機關帳號，用機關帳號登入就自動擔任，不用任命');
  });

  it('單一席次由新人接任，前任同時卸任；多席次滿了就不行；同一人再任是連任', () => {
    let r = start();
    r = act(r, 'gov.appoint', appoint('student-union/vice-president', a, { until }), chair);
    r = act(r, 'gov.appoint', appoint('student-union/vice-president', b, { until }), chair, T0 + DAY);
    expect(offices(r, a, T0 + DAY)).toEqual([]);
    expect(offices(r, b, T0 + DAY)).toEqual(['student-union/vice-president']);
    expect(deriveGov(r, T0 + DAY).personnel.tenures.find((x) => x.email === a.email)!.ended).toMatchObject({ reason: '由繼任者接任' });

    for (const w of [a, b, c]) r = act(r, 'gov.appoint', appoint('student-union/clerk', w), president, T0 + DAY);
    expect(fails(r, 'gov.appoint', appoint('student-union/clerk', d), president, T0 + DAY)).toBe('學生會收發文承辦人只有 3 席，已經滿了');
    expect(fails(r, 'gov.appoint', appoint('student-union/clerk', a), president, T0 + DAY)).toBe('這個人已經擔任學生會收發文承辦人');
  });

  it('公告當選可以填就職日：就職日之前還不算在任，前任做到就職日', () => {
    const r = act(start(), 'gov.appoint', appoint('student-union/president', a, { start: new Date(T0 + 10 * DAY).toISOString(), until }), chair);
    expect(offices(r, a, T0 + 9 * DAY)).toEqual([]);
    expect(offices(r, president, T0 + 9 * DAY)).toEqual(['student-union/president']);
    expect(offices(r, a, T0 + 10 * DAY)).toEqual(['student-union/president']);
    expect(offices(r, president, T0 + 10 * DAY)).toEqual([]);
  });
});

describe('議會同意', () => {
  const nominated = () => act(start(), 'gov.appoint', appoint('council/deputy-speaker', a, { until }), speaker);

  it('提名後等宣告同意，要寫會議決議；宣告後才生效', () => {
    let r = nominated();
    expect(offices(r, a)).toEqual([]);
    expect(pending(r)).toEqual([expect.objectContaining({ n: 2, stage: 'consent', office: 'council/deputy-speaker', email: a.email })]);
    expect(fails(r, 'gov.consent', { appointment: 2, resolution: ' ' }, speaker)).toBe('請寫依據的會議決議（例：第十五屆第三次常會表決通過）');
    expect(fails(r, 'gov.consent', { appointment: 2, resolution: '通過' }, president)).toBe('只有學生議會議長、學生議會副議長可以宣告學生議會大會同意結果');
    r = act(r, 'gov.consent', { appointment: 2, resolution: '第一次常會表決通過', vote: { sitting: 's1', item: 'i3', yes: 20, no: 3 } }, speaker, T0 + DAY);
    expect(offices(r, a, T0 + DAY)).toEqual(['council/deputy-speaker']);
    expect(pending(r, T0 + DAY)).toEqual([]);
  });

  it('宣告不同意，或提名的人撤回：提名結束', () => {
    const denied = act(nominated(), 'gov.consent.deny', { appointment: 2, resolution: '表決未通過' }, speaker);
    expect(deriveGov(denied, T0).personnel).toMatchObject({ pending: [], closed: [expect.objectContaining({ n: 2, outcome: 'denied', reason: '表決未通過' })] });
    expect(fails(nominated(), 'gov.withdraw', { record: 2 }, student)).toBe('只有簽這筆的人可以撤回');
    const withdrawn = act(nominated(), 'gov.withdraw', { record: 2 }, speaker);
    expect(deriveGov(withdrawn, T0).personnel.closed).toEqual([expect.objectContaining({ n: 2, outcome: 'withdrawn' })]);
    expect(offices(withdrawn, a)).toEqual([]);
  });
});

describe('管理員代為登錄與首長背書', () => {
  it('管理員可以任命任何職位（標為代為登錄），但要首長背書', () => {
    let r = act(start(), 'gov.appoint', appoint('tribunal/secretary-general', a), admin);
    expect(pending(r)).toEqual([expect.objectContaining({ stage: 'countersign', proxy: true, organ: 'tribunal' })]);
    expect(fails(r, 'gov.countersign', { record: 2 }, president)).toBe('只有這個機關的首長可以背書');
    r = act(r, 'gov.countersign', { record: 2 }, convener);
    expect(offices(r, a)).toEqual(['tribunal/secretary-general']);
    expect(deriveGov(r, T0).personnel.tenures.at(-1)!.proxy).toBe(true);
  });

  it('背書之後還要議會同意的，接著等宣告同意', () => {
    let r = act(start(), 'gov.appoint', appoint('tribunal/member', a, { until }), admin);
    r = act(r, 'gov.countersign', { record: 2 }, convener);
    expect(pending(r)).toEqual([expect.objectContaining({ stage: 'consent' })]);
    r = act(r, 'gov.consent', { appointment: 2, resolution: '通過' }, speaker);
    expect(offices(r, a)).toEqual(['tribunal/member']);
  });

  it('拒絕背書要寫理由；簽的人可以撤回', () => {
    const r = act(start(), 'gov.appoint', appoint('tribunal/secretary-general', a), admin);
    expect(fails(r, 'gov.countersign.reject', { record: 2, reason: '' }, convener)).toBe('請寫拒絕的理由');
    expect(deriveGov(act(r, 'gov.countersign.reject', { record: 2, reason: '人選有疑慮' }, convener), T0).personnel.closed[0]).toMatchObject({ outcome: 'rejected', reason: '人選有疑慮' });
    expect(deriveGov(act(r, 'gov.withdraw', { record: 2 }, admin), T0).personnel.closed[0]).toMatchObject({ outcome: 'withdrawn' });
  });

  it('中央管理沒有首長：任何一位機關首長都可以背書', () => {
    const r = act(start(), 'gov.appoint', appoint(ADMIN_OFFICE, a), admin);
    expect(fails(r, 'gov.countersign', { record: 2 }, speaker)).toBeNull();
    expect(fails(r, 'gov.countersign', { record: 2 }, student)).toBe('只有這個機關的首長可以背書');
  });

  it('同時擔任法定任命者的職位時，憑那個職位就不用背書', () => {
    const r = act(start(base, [holder(ADMIN_OFFICE, president)]), 'gov.appoint', appoint('student-union/clerk', a), president);
    expect(offices(r, a)).toEqual(['student-union/clerk']);
  });

  it('測試人員可以做所有任免，不用背書', () => {
    const policy = withTesting(base, new Date(T0 + 30 * DAY).toISOString());
    const r = act(start(policy, [holder(TESTER_OFFICE, tester)]), 'gov.appoint', appoint('tribunal/secretary-general', a), tester);
    expect(offices(r, a)).toEqual(['tribunal/secretary-general']);
  });
});

describe('辭職與免職', () => {
  it('辭職立即生效，或填生效日', () => {
    let r = act(start(), 'gov.appoint', appoint('student-union/clerk', a), president);
    expect(fails(r, 'gov.resign', { office: 'student-union/clerk' }, b)).toBe('你目前沒有擔任這個職位');
    r = act(r, 'gov.resign', { office: 'student-union/clerk', effective: new Date(T0 + 7 * DAY).toISOString(), reason: '升學' }, a);
    expect(offices(r, a, T0 + 6 * DAY)).toEqual(['student-union/clerk']);
    expect(offices(r, a, T0 + 7 * DAY)).toEqual([]);
    expect(deriveGov(r, T0).personnel.tenures.at(-1)!.ended).toMatchObject({ reason: '辭職：升學' });
  });

  it('免職要寫理由與依據；法定的免職者直接生效', () => {
    let r = act(start(), 'gov.appoint', appoint('student-union/clerk', a), president);
    expect(fails(r, 'gov.dismiss', { office: 'student-union/clerk', email: a.email, reason: '失職' }, president)).toBe('請寫免職的依據（例：評議會裁判字號）');
    expect(fails(r, 'gov.dismiss', { office: 'student-union/clerk', email: a.email, reason: '失職', basis: '令' }, speaker)).toBe(
      '只有學生會會長、學生評議會召集委員或有「管理任免」權限的人可以免職學生會收發文承辦人',
    );
    r = act(r, 'gov.dismiss', { office: 'student-union/clerk', email: a.email, reason: '失職', basis: '學生會令 115 字第 1 號' }, president);
    expect(offices(r, a)).toEqual([]);
  });

  it('管理員可以免職任何職位，包括法規沒寫可以免職的評議委員（要首長背書）', () => {
    let r = act(start(), 'gov.appoint', appoint('tribunal/member', a, { until }), president);
    r = act(r, 'gov.consent', { appointment: 2, resolution: '通過' }, speaker);
    expect(fails(r, 'gov.dismiss', { office: 'tribunal/member', email: a.email, reason: '失職', basis: '裁判' }, president)).toBe('只有有「管理任免」權限的人可以免職學生評議會評議委員');
    r = act(r, 'gov.dismiss', { office: 'tribunal/member', email: a.email, reason: '失職', basis: '裁判' }, admin);
    expect(offices(r, a)).toEqual(['tribunal/member']);
    r = act(r, 'gov.countersign', { record: 4 }, convener);
    expect(offices(r, a)).toEqual([]);
  });

  it('不能免職自己', () => {
    expect(fails(start(), 'gov.dismiss', { office: ADMIN_OFFICE, email: admin.email, reason: 'x', basis: 'y' }, admin)).toBe('不能免職自己；要離職請用辭職');
  });
});

describe('看守', () => {
  it('任期屆滿、還沒有人接任時是看守，沒有期限；新人上任後卸任', () => {
    let r = start();
    // 選委會主委換人（任期較長），才有人能公告新會長當選
    r = act(r, 'gov.appoint', appoint('election-commission/chair', d, { until: new Date(T0 + 2000 * DAY).toISOString() }), president);
    const t = Date.parse(until) + 400 * DAY;
    expect(rolesOf(deriveGov(r, t), president.email, t).offices).toEqual([expect.objectContaining({ caretaker: true, powers: ['doc.receive'] })]);
    // 看守的人沒有任免權
    expect(fails(r, 'gov.appoint', appoint('student-union/clerk', a), president, t)).toBe('只有學生會會長可以任命學生會收發文承辦人');
    r = act(r, 'gov.consent', { appointment: 2, resolution: '通過' }, speaker);
    r = act(r, 'gov.appoint', appoint('student-union/president', a, { until: new Date(t + 300 * DAY).toISOString() }), d, t);
    expect(offices(r, president, t)).toEqual([]);
  });
});

/**
 * 權限表格：每個職位 × 每項權限 × 在任／看守／卸任，都由 rolesOf + hasPower 這一個地方算。
 * 伺服器每個 API 都用這兩個函式，網頁向 /api/gov/me 拿結果，不自己算。
 */
describe('權限表格', () => {
  const plain = base.offices.filter((o) => !o.account && !o.tester && o.id !== ADMIN_OFFICE);
  const t = { serving: T0, caretaker: Date.parse(until) + DAY };
  const r = act([], 'gov.setup.start', { policy: base, holders: [...plain.map((o, i) => ({ office: o.id, email: `p${i}@bqsh.ntpc.edu.tw`, until })), holder(ADMIN_OFFICE, admin)] }, builder);
  const s = deriveGov(r, T0);

  for (const [i, o] of plain.entries()) {
    it(o.id, () => {
      const email = `p${i}@bqsh.ntpc.edu.tw`;
      const serving = rolesOf(deriveGov(r, t.serving), email, t.serving);
      const caretaker = rolesOf(deriveGov(r, t.caretaker), email, t.caretaker);
      for (const p of POWERS) {
        expect([p, hasPower(serving, p, o.organ)]).toEqual([p, o.powers.includes(p)]);
        expect([p, hasPower(caretaker, p, o.organ)]).toEqual([p, (o.caretakerPowers ?? []).includes(p)]);
        // 別的機關的名義一律不行
        expect([p, hasPower(serving, p, 'no-such-organ')]).toEqual([p, false]);
      }
    });
  }

  it('卸任後沒有任何權限；管理員有所有權限；一般同學沒有', () => {
    const r2 = act(r, 'gov.resign', { office: plain[0].id }, { actor: 'x', email: 'p0@bqsh.ntpc.edu.tw' });
    const after = rolesOf(deriveGov(r2, T0), 'p0@bqsh.ntpc.edu.tw', T0);
    expect(POWERS.filter((p) => hasPower(after, p))).toEqual([]);
    expect(POWERS.every((p) => hasPower(rolesOf(s, admin.email, T0), p))).toBe(true);
    expect(POWERS.filter((p) => hasPower(rolesOf(s, student.email, T0), p))).toEqual([]);
  });
});
