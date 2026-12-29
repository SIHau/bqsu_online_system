import { describe, expect, it } from 'vitest';
import template from '../../../templates/banqiao-2026-10.json';
import { ADMIN_OFFICE, TESTER_OFFICE, withAdmin, withTesting } from './policy';
import type { Office, Policy } from './policy';
import { checkGovOp, deriveGov, rolesOf } from './setup';
import { officesTagged, policyProblems } from './policy';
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


const draftOf = (p: Policy) => ({ organs: p.organs.filter((o) => o.id !== 'testing'), offices: p.offices.filter((o) => o.id !== TESTER_OFFICE), resetBy: p.resetBy });
const policyOf = (r: GovRecord[], t = T0) => deriveGov(r, t).policy!;
const edit = (p: Policy, id: string, f: (o: Office) => Office) => ({ ...draftOf(p), offices: draftOf(p).offices.map((o) => (o.id === id ? f(o) : o)) });
const basis = '學生議會組織法修正（115 學年第 1 次常會）';

describe('用途標記與停用同意者', () => {
  it('範本的議長、會長標了主席；停用預設要議長與學生會長同意', () => {
    expect(policyProblems(base)).toEqual([]);
    expect(officesTagged(base, 'council', 'chair').map((o) => o.id)).toEqual(['council/speaker']);
    expect(officesTagged(base, 'council', 'member').map((o) => o.id)).toEqual(['council/member']);
    expect(base.resetBy).toEqual(['council/speaker', 'student-union/president']);
  });

  it('不認得的標記、不存在的同意者都擋下', () => {
    expect(policyProblems({ ...base, offices: base.offices.map((o) => (o.id === 'council/member' ? { ...o, tags: ['x' as never] } : o)) })[0]).toContain('未知的用途標記');
    expect(policyProblems({ ...base, resetBy: ['nobody/x'] })[0]).toContain('不存在的職位');
  });
});

describe('職務更動', () => {
  it('一定要附依據；有「增刪職務」、不用背書的人改了就生效', () => {
    const p = { ...base, offices: base.offices.map((o) => (o.id === 'council/speaker' ? { ...o, powers: [...o.powers, 'office.manage' as const] } : o)) };
    const r = start(p);
    const d = edit(policyOf(r), 'council/clerk', (o) => ({ ...o, seats: 5 }));
    expect(fails(r, 'gov.office.amend', d, speaker)).toBe('請寫職務更動的依據（例：修法公布的字號）');
    const r2 = act(r, 'gov.office.amend', { ...d, basis }, speaker);
    expect(policyOf(r2).offices.find((o) => o.id === 'council/clerk')!.seats).toBe(5);
    expect(deriveGov(r2, T0).amend.done[0]).toMatchObject({ basis, changes: [{ kind: 'office.edit', text: '修改「學生議會收發文承辦人」的席次' }] });
  });

  it('沒有「增刪職務」的人不能改；沒有任何更動也不行', () => {
    const r = start();
    expect(fails(r, 'gov.office.amend', { ...draftOf(policyOf(r)), basis }, speaker)).toBe('只有有「增刪職務」權限的人可以做職務更動');
    expect(fails(r, 'gov.office.amend', { ...draftOf(policyOf(r)), basis }, admin)).toBe('沒有任何更動');
  });

  it('管理員的更動要被更動機關的首長背書；可以拒絕、撤回', () => {
    const r = start();
    const d = { ...edit(policyOf(r), 'council/clerk', (o) => ({ ...o, seats: 5 })), basis };
    const r2 = act(r, 'gov.office.amend', d, admin);
    const p = deriveGov(r2, T0).amend.pending!;
    expect(p.need).toEqual(['council']);
    expect(policyOf(r2).offices.find((o) => o.id === 'council/clerk')!.seats).toBe(3);
    expect(fails(r2, 'gov.office.countersign', { record: p.n }, president)).toBe('只有被更動機關的首長可以背書');
    expect(fails(r2, 'gov.office.amend', d, admin)).toBe('已經有一筆等待背書的職務更動，請先處理');
    const ok = act(r2, 'gov.office.countersign', { record: p.n }, speaker);
    expect(policyOf(ok).offices.find((o) => o.id === 'council/clerk')!.seats).toBe(5);
    expect(deriveGov(ok, T0).amend.pending).toBeNull();
    const no = act(r2, 'gov.office.reject', { record: p.n, reason: '還沒修法' }, speaker);
    expect(deriveGov(no, T0).amend.closed[0]).toMatchObject({ outcome: 'rejected', reason: '還沒修法' });
    const back = act(r2, 'gov.office.withdraw', { record: p.n }, admin);
    expect(deriveGov(back, T0).amend.closed[0].outcome).toBe('withdrawn');
  });

  it('動到首長、任免權限或新增機關這類全站的事，要每個機關的首長', () => {
    const r = start();
    const p = policyOf(r);
    const d = { ...edit(p, 'council/secretary-general', (o) => ({ ...o, powers: [...o.powers, 'personnel.manage' as const] })), basis };
    let x = act(r, 'gov.office.amend', d, admin);
    const n = deriveGov(x, T0).amend.pending!.n;
    expect(deriveGov(x, T0).amend.pending!.need.sort()).toEqual(['council', 'election-commission', 'student-union', 'tribunal']);
    for (const h of [speaker, president, convener]) x = act(x, 'gov.office.countersign', { record: n }, h);
    expect(policyOf(x).offices.find((o) => o.id === 'council/secretary-general')!.powers).not.toContain('personnel.manage');
    expect(fails(x, 'gov.office.countersign', { record: n }, speaker)).toBe('你已經背書過了');
    x = act(x, 'gov.office.countersign', { record: n }, chair);
    expect(policyOf(x).offices.find((o) => o.id === 'council/secretary-general')!.powers).toContain('personnel.manage');
  });

  it('裁撤首長職位也算全站的事', () => {
    const r = start();
    const x = act(r, 'gov.office.amend', { ...edit(policyOf(r), 'tribunal/convener', (o) => ({ ...o, abolished: true }) as never), basis }, admin);
    expect(deriveGov(x, T0).amend.pending!.need).toHaveLength(4);
  });

  it('改機關名留下舊名；新增職位、改用途標記、改機關帳號都可以', () => {
    const r = start(withTesting(base, until), [holder(TESTER_OFFICE, tester)]);
    const p = policyOf(r);
    const d = draftOf(p);
    const next = {
      ...d,
      organs: d.organs.map((o) => (o.id === 'council' ? { ...o, name: '學生代表大會' } : o)),
      offices: [
        ...d.offices.map((o) => (o.id === 'council/clerk' ? { ...o, tags: ['secretary' as const] } : o)),
        { id: 'council/account', organ: 'council', name: '議會帳號', powers: ['doc.send' as const], appointBy: [], account: 'council@gmail.com' },
      ],
      basis,
    };
    const x = act(r, 'gov.office.amend', next, tester);
    const q = policyOf(x);
    expect(q.organs.find((o) => o.id === 'council')).toMatchObject({ name: '學生代表大會', formerNames: [{ name: '學生議會', until: new Date(T0).toISOString() }] });
    expect(deriveGov(x, T0).amend.done[0].changes.map((c) => c.kind)).toEqual(['organ.rename', 'office.edit', 'office.add']);
    expect(offices(x, { actor: 'person:google:council', email: 'council@gmail.com' })).toEqual(['council/account']);
    const y = act(x, 'gov.office.amend', { ...edit(q, 'council/account', (o) => ({ ...o, account: 'council2@gmail.com' })), basis }, tester);
    expect(deriveGov(y, T0).amend.done[1].changes[0].text).toBe('「學生代表大會議會帳號」的機關帳號改為 council2@gmail.com');
    expect(offices(y, { actor: 'person:google:council', email: 'council@gmail.com' })).toEqual([]);
  });

  it('不能刪機關、刪職位、搬機關、恢復裁撤的職位', () => {
    const r = start(withTesting(base, until), [holder(TESTER_OFFICE, tester)]);
    const p = policyOf(r);
    const d = draftOf(p);
    const no = (x: Record<string, unknown>) => fails(r, 'gov.office.amend', { ...x, basis }, tester);
    expect(no({ ...d, organs: d.organs.filter((o) => o.id !== 'tribunal'), offices: d.offices.filter((o) => o.organ !== 'tribunal') })).toBe('不能刪除機關「學生評議會」');
    expect(no({ ...d, offices: d.offices.filter((o) => o.id !== 'council/clerk') })).toBe('不能刪除「學生議會收發文承辦人」；要拿掉請用裁撤');
    expect(no(edit(p, 'council/clerk', (o) => ({ ...o, organ: 'tribunal' })))).toBe('不能把「學生議會收發文承辦人」搬到別的機關；請裁撤後在新機關新增');
    const x = act(r, 'gov.office.amend', { ...edit(p, 'council/clerk', (o) => ({ ...o, abolished: true }) as never), basis }, tester);
    expect(fails(x, 'gov.office.amend', { ...edit(policyOf(x), 'council/clerk', (o) => ({ ...o, abolished: undefined })), basis }, tester)).toBe('「學生議會收發文承辦人」已經裁撤，不能恢復；請新增一個職位');
  });

  it('裁撤職位：現任者卸任，等待中的任免一併結束', () => {
    let r = start(withTesting(base, until), [holder(TESTER_OFFICE, tester)]);
    r = act(r, 'gov.appoint', appoint('council/clerk', a), tester);
    r = act(r, 'gov.appoint', appoint('council/deputy-speaker', b, { until }), speaker);
    expect(offices(r, a)).toEqual(['council/clerk']);
    const p = policyOf(r);
    const d = { ...draftOf(p), offices: draftOf(p).offices.map((o) => (o.id === 'council/clerk' || o.id === 'council/deputy-speaker' ? { ...o, abolished: true } : o)) };
    const x = act(r, 'gov.office.amend', { ...d, basis }, tester, T0 + DAY);
    expect(offices(x, a, T0 + DAY)).toEqual([]);
    const s = deriveGov(x, T0 + DAY);
    expect(s.personnel.tenures.find((t) => t.email === a.email)!.ended!.reason).toBe('職位裁撤');
    expect(s.personnel.pending).toEqual([]);
    expect(s.personnel.closed.at(-1)).toMatchObject({ outcome: 'abolished', reason: '職位裁撤' });
    expect(s.amend.done[0].changes.map((c) => c.text)).toEqual(['裁撤「學生議會副議長」', '裁撤「學生議會收發文承辦人」']);
  });
});

describe('停用', () => {
  const ended = T0 + 100 * DAY;
  const r = start(withTesting(base, new Date(T0 + 30 * DAY).toISOString()), [holder(TESTER_OFFICE, tester)]);

  it('測試階段內，測試人員或任一位首長就能停用', () => {
    expect(deriveGov(act(r, 'gov.setup.reset', { epoch: 1 }, convener), T0).status).toBe('none');
  });

  it('測試階段結束後，要議長與學生會長都在 7 天內同意', () => {
    expect(fails(r, 'gov.setup.reset', { epoch: 1 }, convener, ended)).toBe('測試階段結束後，停用要學生議會議長、學生會會長都同意');
    expect(fails(r, 'gov.setup.reset', { epoch: 1 }, tester, ended)).toBe('測試階段結束後，停用要學生議會議長、學生會會長都同意');
    const x = act(r, 'gov.setup.reset', { epoch: 1, reason: '重來' }, speaker, ended);
    expect(deriveGov(x, ended).status).toBe('active');
    expect(deriveGov(x, ended).resetVotes).toMatchObject([{ office: 'council/speaker', reason: '重來' }]);
    expect(fails(x, 'gov.setup.reset', { epoch: 1 }, speaker, ended)).toBe('你已經同意停用了，等其他人同意');
    expect(deriveGov(act(x, 'gov.setup.reset', { epoch: 1 }, president, ended + DAY), ended + DAY).status).toBe('none');
    // 超過 7 天，前一位的同意就不算了
    expect(deriveGov(act(x, 'gov.setup.reset', { epoch: 1 }, president, ended + 8 * DAY), ended + 8 * DAY).status).toBe('active');
  });

  it('同意者可以用職務更動改；沒有設定就不能停用', () => {
    const p = policyOf(r);
    const x = act(r, 'gov.office.amend', { ...draftOf(p), resetBy: [], basis }, tester);
    expect(deriveGov(x, T0).amend.done[0].changes[0].text).toBe('測試階段結束後不能停用');
    expect(fails(x, 'gov.setup.reset', { epoch: 1 }, speaker, ended)).toBe('測試階段已經結束，職務設定沒有指定誰可以停用');
  });
});

describe('議事名冊帶進人事', () => {
  // 議長有學生議會的「建立會議」權限
  const sec = speaker;
  const withSec = () => start(withTesting(base, until), [holder(TESTER_OFFICE, tester)]);

  it('名冊上的人擔任學生議員、有議員的權限；從名冊拿掉就卸任', () => {
    let r = withSec();
    r = act(r, 'gov.roster.set', { organ: 'council', members: [{ email: a.email, name: '甲' }, { email: b.email }] }, sec);
    expect(offices(r, a)).toEqual(['council/member']);
    expect(rolesOf(deriveGov(r, T0), a.email, T0).offices[0].powers).toContain('meeting.vote');
    r = act(r, 'gov.roster.set', { organ: 'council', members: [{ email: b.email }] }, sec);
    expect(offices(r, a)).toEqual([]);
    expect(offices(r, b)).toEqual(['council/member']);
  });

  it('人事不能任命學生議員：以議事名冊為主', () => {
    expect(fails(withSec(), 'gov.appoint', appoint('council/member', a, { until }), tester)).toBe('學生議會學生議員請在議事的議員名單加入');
  });

  it('只有這個機關有「建立會議」權限的人可以更新；email 要正確、不重複', () => {
    const r = withSec();
    expect(fails(r, 'gov.roster.set', { organ: 'council', members: [] }, president)).toBe('只有這個機關有「建立會議」權限的人可以更新議事名冊');
    expect(fails(r, 'gov.roster.set', { organ: 'council', members: [{ email: 'x' }] }, sec)).toBe('名冊上每一位都要有學校帳號 email');
    expect(fails(r, 'gov.roster.set', { organ: 'council', members: [{ email: a.email }, { email: a.email }] }, sec)).toContain('重複出現在名冊');
    expect(fails(r, 'gov.roster.set', { organ: 'tribunal', members: [] }, sec)).toBe('只有這個機關有「建立會議」權限的人可以更新議事名冊');
  });

  it('議事那邊確認過（trusted）就不再看人事權限；沒有用途標記時退回 council/member', () => {
    const untagged = { ...base, offices: base.offices.map((o) => ({ ...o, tags: undefined })) };
    const r = start(withTesting(untagged, until), [holder(TESTER_OFFICE, tester)]);
    expect(fails(r, 'gov.roster.set', { organ: 'council', members: [{ email: a.email }], trusted: true }, president)).toBeNull();
  });
});
