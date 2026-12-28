import { TESTER_OFFICE, activeOffices, officeLabel, officeOf, organOf, policyProblems } from './policy';
import type { Office, Organ, Policy } from './policy';
import { canCountersign, holdsAt, personnelRight } from './personnel';
import type { PersonRef, PersonnelState, RoleView } from './personnel';

/**
 * 職務更動：啟用後改機關與職位（使用者 2026-12-28 決定，見人事討論文件 2-10）。
 *
 * - 有「增刪職務」權限的人送出整份新的機關與職位，伺服器比對出每一項更動，記成一筆。
 * - 一定要附依據（例：修法公布的字號）。
 * - 可以：新增機關、改機關名（舊名留著，舊公文對得上）、新增職位、改職位的名稱、席次、權限、任免規則、
 *   機關帳號、用途標記、裁撤職位、改「停用要誰同意」。
 * - 不能：刪機關、刪職位（要拿掉請裁撤）、把職位搬到別的機關、恢復裁撤的職位、改測試人員。
 * - 擔任者的職位設定了「職務更動要首長背書」時（管理員預設如此）先等背書：被更動機關的首長各一位；
 *   動到新增機關、首長（含裁撤首長或有任免權的職位）、任免與職務權限、背書設定、停用同意者這類全站的事，要每個機關的首長。
 * - 裁撤職位時，現任者同時卸任，等待中的任免一併結束。
 * - 一次送出的多項更動是同一筆：一起生效或一起不生效。
 */

export const AMEND_RECORD_TYPES = ['gov.office.amend', 'gov.office.countersign', 'gov.office.reject', 'gov.office.withdraw'] as const;
export type AmendRecordType = (typeof AMEND_RECORD_TYPES)[number];

export const AMEND_RECORD_LABELS: Record<AmendRecordType, string> = {
  'gov.office.amend': '職務更動',
  'gov.office.countersign': '背書職務更動',
  'gov.office.reject': '拒絕背書職務更動',
  'gov.office.withdraw': '撤回職務更動',
};

export type AmendChangeKind = 'organ.add' | 'organ.rename' | 'organ.edit' | 'office.add' | 'office.edit' | 'office.account' | 'office.abolish' | 'reset-by';

/** 一項更動，給畫面與紀錄看 */
export interface AmendChange {
  kind: AmendChangeKind;
  /** 機關或職位 id */
  id: string;
  text: string;
}

/** 網頁送來的內容：整份新的機關與職位 */
export interface AmendDraft {
  organs: Organ[];
  /** 要裁撤的職位把 abolished 設成 true（時間由伺服器填） */
  offices: Array<Omit<Office, 'abolished'> & { abolished?: string | boolean }>;
  resetBy?: string[];
}

export interface AmendPending {
  /** 職務更動那筆紀錄的編號 */
  n: number;
  draft: AmendDraft;
  changes: AmendChange[];
  basis: string;
  note?: string;
  /** 要哪幾個機關的首長背書 */
  need: string[];
  signed: Array<{ organ: string; by: PersonRef; at: string }>;
  by: PersonRef;
  at: string;
}

export interface AmendDone {
  n: number;
  at: string;
  changes: AmendChange[];
  basis: string;
  note?: string;
  by: PersonRef;
}

export interface AmendClosed {
  n: number;
  outcome: 'rejected' | 'withdrawn';
  at: string;
  by: PersonRef;
  reason?: string;
}

export interface AmendState {
  /** 一次只能有一筆等待背書，免得兩份設定互相蓋掉 */
  pending: AmendPending | null;
  done: AmendDone[];
  closed: AmendClosed[];
}

export const emptyAmend = (): AmendState => ({ pending: null, done: [], closed: [] });

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sorted = <T>(a: T[] | undefined) => [...(a ?? [])].sort();
const isTesting = (o: { id: string }) => o.id === TESTER_OFFICE;

/** 職位欄位的中文名稱；比對時照這個順序列出 */
const FIELDS: Array<[keyof Office, string, boolean]> = [
  ['name', '名稱', false],
  ['seats', '席次', false],
  ['head', '首長', false],
  ['powers', '權限', true],
  ['caretakerPowers', '看守權限', true],
  ['appointBy', '由誰任命', true],
  ['consentBy', '宣告同意', true],
  ['consentLabel', '同意的程序', false],
  ['dismissBy', '由誰免職', true],
  ['termRequired', '任期必填', false],
  ['endorse', '要首長背書', true],
  ['tags', '用途標記', true],
  ['public', '名冊公開', false],
  ['basis', '依據', false],
];

/** 會影響全站的權限：動到要每個機關的首長背書 */
const WIDE_POWERS = ['personnel.manage', 'office.manage'] as const;

/** 把網頁送來的內容整理成新的 Policy：機關改名記下舊名，裁撤填時間，測試人員照舊 */
export function amendedPolicy(old: Policy, d: AmendDraft, at: string): Policy {
  const organs: Organ[] = d.organs
    .filter((o) => o.id !== 'testing')
    .map((o) => {
      const prev = organOf(old, o.id);
      const { formerNames: _drop, ...rest } = o;
      if (!prev) return { ...rest, name: rest.name.trim() };
      const formerNames = [...(prev.formerNames ?? []), ...(prev.name !== o.name.trim() ? [{ name: prev.name, until: at }] : [])];
      return { ...rest, name: rest.name.trim(), ...(formerNames.length ? { formerNames } : {}) };
    });
  const testingOrgan = organOf(old, 'testing');
  const offices: Office[] = d.offices
    .filter((o) => !isTesting(o))
    .map((o) => {
      const prev = officeOf(old, o.id);
      if (prev?.abolished) return prev;
      const { abolished, ...rest } = o;
      const clean: Office = { ...rest };
      for (const k of Object.keys(clean) as Array<keyof Office>) if (clean[k] === undefined) delete clean[k];
      return abolished ? { ...clean, abolished: at } : clean;
    });
  const tester = officeOf(old, TESTER_OFFICE);
  const resetBy = d.resetBy ?? old.resetBy;
  const { resetBy: _r, ...base } = old;
  return {
    ...base,
    organs: testingOrgan ? [...organs, testingOrgan] : organs,
    offices: tester ? [...offices, tester] : offices,
    ...(resetBy?.length ? { resetBy } : {}),
  };
}

/** 比對新舊設定，列出每一項更動 */
export function amendChanges(old: Policy, next: Policy): AmendChange[] {
  const out: AmendChange[] = [];
  for (const o of next.organs) {
    const prev = organOf(old, o.id);
    if (!prev) out.push({ kind: 'organ.add', id: o.id, text: `新增機關「${o.name}」` });
    else {
      if (prev.name !== o.name) out.push({ kind: 'organ.rename', id: o.id, text: `「${prev.name}」改名為「${o.name}」` });
      if (!same(prev.basis, o.basis)) out.push({ kind: 'organ.edit', id: o.id, text: `修改「${o.name}」的依據` });
    }
  }
  for (const o of next.offices) {
    const prev = officeOf(old, o.id);
    const label = officeLabel(next, o.id);
    if (!prev) {
      out.push({ kind: 'office.add', id: o.id, text: `新增職位「${label}」${o.account ? `（機關帳號 ${o.account}）` : ''}` });
      continue;
    }
    if (prev.abolished) continue;
    if (o.abolished) {
      out.push({ kind: 'office.abolish', id: o.id, text: `裁撤「${officeLabel(old, o.id)}」` });
      continue;
    }
    if (!same(prev.account, o.account)) out.push({ kind: 'office.account', id: o.id, text: `「${label}」的機關帳號${o.account ? `改為 ${o.account}` : '拿掉'}` });
    const fields = FIELDS.filter(([k, , set]) => !(set ? same(sorted(prev[k] as string[]), sorted(o[k] as string[])) : same(prev[k], o[k]))).map(([, l]) => l);
    if (fields.length) out.push({ kind: 'office.edit', id: o.id, text: `修改「${label}」的${fields.join('、')}` });
  }
  if (!same(sorted(old.resetBy), sorted(next.resetBy))) {
    const names = (next.resetBy ?? []).map((id) => officeLabel(next, id)).join('、');
    out.push({ kind: 'reset-by', id: 'resetBy', text: names ? `測試階段結束後的停用改由${names}同意` : '測試階段結束後不能停用' });
  }
  return out;
}

/** 這次更動要哪幾個機關的首長背書 */
export function amendNeeds(old: Policy, next: Policy, changes: AmendChange[]): string[] {
  const headOrgans = [...new Set(activeOffices(old).filter((o) => o.head).map((o) => o.organ))];
  const wide = changes.some((c) => {
    if (c.kind === 'organ.add' || c.kind === 'reset-by') return true;
    if (c.kind !== 'office.edit' && c.kind !== 'office.add' && c.kind !== 'office.abolish') return false;
    const a = officeOf(old, c.id);
    // 裁撤等於拿掉首長與所有權限
    const b: Office = c.kind === 'office.abolish' ? { ...a!, head: false, powers: [], endorse: a!.endorse } : officeOf(next, c.id)!;
    const widePowers = (o?: Office) => WIDE_POWERS.filter((p) => o?.powers.includes(p)).join();
    return !!a?.head !== !!b.head || widePowers(a) !== widePowers(b) || !same(sorted(a?.endorse), sorted(b.endorse));
  });
  if (wide) return headOrgans;
  const organs = changes.map((c) => (c.kind.startsWith('organ.') ? c.id : (officeOf(next, c.id) ?? officeOf(old, c.id))!.organ));
  return [...new Set(organs)];
}

/** 檢查網頁送來的新設定；可以就回整理好的 Policy 與更動 */
export function amendProblem(old: Policy, body: Record<string, unknown>, at: string): { problem: string } | { next: Policy; changes: AmendChange[]; draft: AmendDraft } {
  const d = body as unknown as AmendDraft;
  if (!Array.isArray(d.organs) || !Array.isArray(d.offices)) return { problem: '缺少機關與職位設定' };
  if (d.resetBy !== undefined && (!Array.isArray(d.resetBy) || d.resetBy.some((x) => typeof x !== 'string'))) return { problem: '停用的同意者格式不正確' };
  for (const o of d.organs) if (!o || typeof o.id !== 'string' || typeof o.name !== 'string') return { problem: '機關設定格式不正確' };
  for (const o of d.offices) if (!o || typeof o.id !== 'string' || typeof o.organ !== 'string' || typeof o.name !== 'string' || !Array.isArray(o.powers) || !Array.isArray(o.appointBy)) return { problem: '職位設定格式不正確' };
  for (const prev of old.organs) if (prev.id !== 'testing' && !d.organs.some((o) => o.id === prev.id)) return { problem: `不能刪除機關「${prev.name}」` };
  for (const prev of old.offices) {
    if (isTesting(prev)) continue;
    const o = d.offices.find((x) => x.id === prev.id);
    const label = officeLabel(old, prev.id);
    if (!o) return { problem: `不能刪除「${label}」；要拿掉請用裁撤` };
    if (o.organ !== prev.organ) return { problem: `不能把「${label}」搬到別的機關；請裁撤後在新機關新增` };
    if (prev.abolished && !o.abolished) return { problem: `「${label}」已經裁撤，不能恢復；請新增一個職位` };
  }
  for (const o of d.offices) {
    if (officeOf(old, o.id) || isTesting(o)) continue;
    if (o.tester) return { problem: '不能新增測試人員職位' };
    if (o.abolished) return { problem: `新增的「${o.name}」不能同時裁撤` };
  }
  const next = amendedPolicy(old, d, at);
  const problems = policyProblems(next);
  if (problems.length) return { problem: problems[0] };
  if (!activeOffices(next).some((o) => o.head) && !next.testing) return { problem: '至少要留一位機關首長，之後的任免才有人能背書' };
  for (const id of next.resetBy ?? []) if (officeOf(next, id)?.abolished) return { problem: `${officeLabel(next, id)}已經裁撤，不能當停用的同意者` };
  const changes = amendChanges(old, next);
  if (!changes.length) return { problem: '沒有任何更動' };
  return { next, changes, draft: d };
}

export interface AmendCtx {
  policy: Policy;
  amend: AmendState;
  roles: RoleView;
  email: string;
  nowMs: number;
}

/** 憑什麼可以做職務更動：測試人員、有「增刪職務」權限的人（看設定要不要背書） */
export const amendRight = (policy: Policy, roles: RoleView) => personnelRight(policy, roles, [], 'office', 'office.manage');

/** 還沒背書、我能背書的機關 */
export const amendSignable = (policy: Policy, p: AmendPending, roles: RoleView) =>
  p.need.filter((o) => !p.signed.some((s) => s.organ === o) && canCountersign(policy, roles, o));

/** 能不能做這個職務更動動作；可以就回 null */
export function checkAmendOp(type: AmendRecordType, body: Record<string, unknown>, c: AmendCtx): string | null {
  const { policy, amend, roles, email, nowMs } = c;
  const p = amend.pending;
  switch (type) {
    case 'gov.office.amend': {
      if (!amendRight(policy, roles)) return '只有有「增刪職務」權限的人可以做職務更動';
      if (p) return '已經有一筆等待背書的職務更動，請先處理';
      const basis = str(body.basis, 201);
      if (!basis) return '請寫職務更動的依據（例：修法公布的字號）';
      if (basis.length > 200) return '依據最多 200 字';
      if (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 500)) return '說明最多 500 字';
      const r = amendProblem(policy, body, new Date(nowMs).toISOString());
      return 'problem' in r ? r.problem : null;
    }
    case 'gov.office.countersign':
    case 'gov.office.reject': {
      if (!p || p.n !== body.record) return '找不到等待背書的職務更動';
      if (!amendSignable(policy, p, roles).length) return p.need.some((o) => canCountersign(policy, roles, o)) ? '你已經背書過了' : '只有被更動機關的首長可以背書';
      if (type === 'gov.office.reject') {
        const reason = str(body.reason, 501);
        if (!reason) return '請寫拒絕的理由';
        if (reason.length > 500) return '理由最多 500 字';
      }
      return null;
    }
    case 'gov.office.withdraw': {
      if (!p || p.n !== body.record) return '找不到等待背書的職務更動';
      if (p.by.email !== email && !amendRight(policy, roles)) return '只有送出的人或有「增刪職務」權限的人可以撤回';
      return null;
    }
  }
}

export interface AmendRecord {
  n: number;
  type: AmendRecordType;
  actor: string;
  email?: string;
  name?: string;
  at: string;
  body: Record<string, unknown>;
}

/** 讓職務更動生效：換上新設定；裁撤的職位現任者卸任、等待中的任免結束 */
function takeEffect(policy: Policy, personnel: PersonnelState, d: AmendDraft, at: string): { policy: Policy; personnel: PersonnelState } {
  const next = amendedPolicy(policy, d, at);
  const t = Date.parse(at);
  const gone = new Set(next.offices.filter((o) => o.abolished === at && !officeOf(policy, o.id)?.abolished).map((o) => o.id));
  if (!gone.size) return { policy: next, personnel };
  return {
    policy: next,
    personnel: {
      ...personnel,
      tenures: personnel.tenures.map((x) => (gone.has(x.office) && (holdsAt(x, t) || (!x.ended && Date.parse(x.from) > t)) ? { ...x, ended: { at, reason: '職位裁撤' } } : x)),
      pending: personnel.pending.filter((p) => !gone.has(p.office)),
      closed: [
        ...personnel.closed,
        ...personnel.pending.filter((p) => gone.has(p.office)).map((p) => ({ n: p.n, outcome: 'abolished' as const, at, by: p.by, reason: '職位裁撤' })),
      ],
    },
  };
}

/** 照順序套用一筆職務更動紀錄（已經由 checkAmendOp 檢查過）；roles 是簽的人當時的職位 */
export function applyAmend(
  policy: Policy,
  amend: AmendState,
  personnel: PersonnelState,
  r: AmendRecord,
  roles: RoleView,
): { policy: Policy; amend: AmendState; personnel: PersonnelState } {
  const by: PersonRef = { actor: r.actor, ...(r.email ? { email: r.email } : {}), ...(r.name ? { name: r.name } : {}) };
  const b = r.body;
  const finish = (p: Pick<AmendPending, 'n' | 'draft' | 'changes' | 'basis' | 'note' | 'by'>) => {
    const done = takeEffect(policy, personnel, p.draft, r.at);
    const entry: AmendDone = { n: p.n, at: r.at, changes: p.changes, basis: p.basis, ...(p.note ? { note: p.note } : {}), by: p.by };
    return { ...done, amend: { ...amend, pending: null, done: [...amend.done, entry] } };
  };
  switch (r.type) {
    case 'gov.office.amend': {
      const res = amendProblem(policy, b, r.at);
      if ('problem' in res) return { policy, amend, personnel };
      const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim() : undefined;
      const item = { n: r.n, draft: res.draft, changes: res.changes, basis: String(b.basis).trim(), ...(note ? { note } : {}), by };
      if (!amendRight(policy, roles)?.endorse) return finish(item);
      return { policy, personnel, amend: { ...amend, pending: { ...item, need: amendNeeds(policy, res.next, res.changes), signed: [], at: r.at } } };
    }
    case 'gov.office.countersign': {
      const p = amend.pending!;
      const signed = [...p.signed, ...amendSignable(policy, p, roles).map((organ) => ({ organ, by, at: r.at }))];
      if (p.need.every((o) => signed.some((s) => s.organ === o))) return finish(p);
      return { policy, personnel, amend: { ...amend, pending: { ...p, signed } } };
    }
    case 'gov.office.reject':
    case 'gov.office.withdraw': {
      const p = amend.pending!;
      const reason = r.type === 'gov.office.reject' ? String(b.reason).trim() : undefined;
      const closed: AmendClosed = { n: p.n, outcome: r.type === 'gov.office.reject' ? 'rejected' : 'withdrawn', at: r.at, by, ...(reason ? { reason } : {}) };
      return { policy, personnel, amend: { ...amend, pending: null, closed: [...amend.closed, closed] } };
    }
  }
}
