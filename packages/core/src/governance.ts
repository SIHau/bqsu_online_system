import { GOV_EVENT_TYPES, PROTOCOL_VERSION, effectiveTime, eventId, signEvent, verifyEventSignature, verifyWitness } from './event';
import type { GovEventType, SignedEvent, UnsignedEvent } from './event';
import type { KeyPair } from './keys';
import { canonicalize } from './jcs';
import { POWERS, accountEmails, isAccountEmail, officeLabel, officeOf, organOf, policyId, policyProblems, renameOrganOffices } from './policy';
import { googleActor, verifyGoogleBinding } from './identity';
import type { GoogleClaims, IdentityTrust } from './identity';
import type { EndorseKind, Office, Organ, Policy, Power } from './policy';
import { orderEvents } from './order';

/**
 * 治理帳本：一份 Policy 加上一串治理事件。Role 沒有任何寫入的地方，
 * 一律由 deriveGovernance() 從事件重算；算不出來的任命、辭職、免職就是無效事件。
 */
export interface Ledger {
  policy: Policy;
  events: SignedEvent[];
}

export const GOV_EVENT_LABELS: Record<GovEventType, string> = {
  'gov.genesis': '啟用',
  'gov.endorse': '啟用確認',
  'gov.appoint': '任命',
  'gov.consent': '同意',
  'gov.resign': '辭職',
  'gov.dismiss': '免職',
  'gov.bind': '綁定學校帳號',
  'gov.amend': '職務更動',
  'gov.countersign': '首長背書',
};

// ---------- 身分 ----------

/**
 * 兩種身分：
 * - person:local:<公鑰 base64url 前 16 碼>：由裝置鑰直接推出，只證明「同一把鑰匙」。
 * - person:google:<sub>：學校 Google 帳號，要有一筆有效的 gov.bind 把裝置鑰綁上去（identity.ts）。
 */
export function localActorOf(keyId: string): string {
  return `person:local:${keyId.replace(/^ed25519:/, '').slice(0, 16)}`;
}

/** 已驗證的身分綁定：行為人 → 可以代表他的裝置鑰 */
export type Bindings = Map<string, { keys: Set<string>; claims: GoogleClaims }>;

/** 這把鑰匙能不能代表這個行為人 */
export function actorKeyProblem(actor: string, actorKey: string, bindings?: Bindings): string | null {
  if (actor.startsWith('person:local:')) return localActorOf(actorKey) === actor ? null : '簽章金鑰不屬於這個行為人';
  if (actor.startsWith('person:google:'))
    return bindings?.get(actor)?.keys.has(actorKey) ? null : '這把裝置鑰沒有和這個學校帳號綁定（缺少有效的 gov.bind）';
  return '不支援這種身分';
}

/** gov.bind 的 subject：身分綁定不屬於任何一本帳本，同一筆綁定可以帶到任何地方 */
export const BIND_SUBJECT = 'identity:google';

/** 檢查一筆 gov.bind；有效就回傳 Google 帳號資訊 */
export function bindProblem(e: SignedEvent, policy: Policy, trust?: IdentityTrust, accounts: string[] = []): { problem: string } | { claims: GoogleClaims } {
  if (e.type !== 'gov.bind') return { problem: '不是身分綁定事件' };
  if (e.subject !== BIND_SUBJECT || e.body.provider !== 'google' || typeof e.body.idToken !== 'string') return { problem: '身分綁定格式不正確' };
  if (!verifyEventSignature(e)) return { problem: '簽章無效' };
  const google = policy.identity?.google;
  const r = verifyGoogleBinding(e.body.idToken, e.actorKey, google && { ...google, accounts: [...(google.accounts ?? []), ...accounts] }, trust);
  if (!r.ok) return { problem: r.problem };
  if (googleActor(r.claims.sub) !== e.actor) return { problem: '綁定事件的行為人和 Google 帳號不符' };
  return { claims: r.claims };
}

/** 從一組事件找出所有有效的身分綁定 */
export function bindingsOf(events: SignedEvent[], policy: Policy, trust?: IdentityTrust, accounts: string[] = []): Bindings {
  const out: Bindings = new Map();
  for (const e of events) {
    if (e.type !== 'gov.bind') continue;
    const r = bindProblem(e, policy, trust, accounts);
    if (!('claims' in r)) continue;
    const b = out.get(e.actor) ?? { keys: new Set<string>(), claims: r.claims };
    b.keys.add(e.actorKey);
    out.set(e.actor, b);
  }
  return out;
}

/**
 * 帳本裡出現過的機關帳號 email（啟用時的 Policy，加上職務更動設定的）。學校網域以外的帳號只有這些可以綁定；
 * 綁定只證明「這把裝置鑰屬於這個帳號」，職位仍只看現行 Policy。
 */
export function ledgerAccounts(ledger: Ledger): string[] {
  const out = new Set(accountEmails(ledger.policy));
  for (const e of ledger.events) {
    const a = e.type === 'gov.amend' && e.body.op === 'office' ? (e.body.office as { account?: unknown } | undefined)?.account : undefined;
    if (typeof a === 'string' && isAccountEmail(a)) out.add(a);
  }
  return [...out];
}

/** 簽署身分綁定：idToken 是 Google 以 deviceKeyNonce(key.id) 為 nonce 簽發的 */
export function createBinding(idToken: string, actor: string, key: KeyPair, now: string): SignedEvent {
  return signEvent({ type: 'gov.bind', subject: BIND_SUBJECT, actor, prev: [], claimedAt: now, body: { provider: 'google', idToken } }, key);
}

// ---------- 推導結果 ----------

export interface Tenure {
  /** 產生這段任期的事件（啟用為 genesis id + #序號） */
  id: string;
  office: string;
  person: string;
  /** 顯示用姓名（任命時填寫，選填） */
  name?: string;
  from: string;
  /** 任期屆滿日；過了仍未有繼任者時為看守 */
  until?: string;
  ended?: { at: string; reason: string; by: string };
}

export interface GovCheck {
  id: string;
  event: SignedEvent;
  valid: boolean;
  problem?: string;
  /** 已簽署但還在等待（例：任命等待議會同意、啟用等待確認） */
  pending?: boolean;
  /** 有效但沒有改變任何事（例：重複確認） */
  noEffect?: boolean;
}

export interface GovDerivation {
  policyId: string;
  policyProblems: string[];
  /** 啟用事件 id，也是其他治理事件的 subject */
  ledgerId?: string;
  /** 所有首長都已確認 */
  active: boolean;
  activeAt?: string;
  /** 還沒確認的首長職位 */
  awaitingEndorsement: Array<{ office: string; person: string }>;
  tenures: Tenure[];
  events: GovCheck[];
  /** 已驗證的學校帳號綁定 */
  bindings: Bindings;
  /** 套用所有職務更動之後的現行 Policy（帳本的 policy 是啟用時的版本） */
  policy: Policy;
  /** 等待首長背書的任免與職務更動 */
  awaitingCountersign: Countersign[];
}

export interface Countersign {
  /** 等待背書的事件 id */
  id: string;
  type: 'gov.appoint' | 'gov.dismiss' | 'gov.amend';
  /** 誰簽的 */
  by: string;
  /** 涉及的職位或機關 */
  office?: string;
  organ: string;
}

const ms = (iso: string) => Date.parse(iso);

/** 某人在時間 t 是否擔任某職位；caretaker 表示任期已屆滿、只剩看守權限 */
export function holdsAt(d: GovDerivation, person: string, office: string, t: string): { tenure: Tenure; caretaker: boolean } | null {
  const at = ms(t);
  for (const x of d.tenures) {
    if (x.person !== person || x.office !== office) continue;
    if (ms(x.from) > at || (x.ended && ms(x.ended.at) <= at)) continue;
    return { tenure: x, caretaker: !!x.until && ms(x.until) < at };
  }
  return null;
}

/** 測試階段內（Policy.testing.until 之前）以非看守身分擔任測試人員 */
export function testerAt(policy: Policy, d: GovDerivation, person: string, t: string): boolean {
  if (!policy.testing || !(ms(t) < ms(policy.testing.until))) return false;
  return policy.offices.some((o) => {
    if (!o.tester) return false;
    const h = holdsAt(d, person, o.id, t);
    return !!h && !h.caretaker;
  });
}

/** 某人在時間 t 擔任這個職位時擁有的權限；測試階段的測試人員擁有每個職位的權限 */
export function powersAt(policy: Policy, d: GovDerivation, person: string, office: string, t: string): Power[] {
  const h = holdsAt(d, person, office, t);
  const o = officeOf(policy, office);
  if (o && testerAt(policy, d, person, t)) return o.powers;
  // 測試人員職位只在測試階段內有權限
  if (!h || !o || o.tester || o.abolished) return [];
  return h.caretaker ? (o.caretakerPowers ?? []) : o.powers;
}

/** 能替這個機關的更動背書的人：該機關的現任首長；機關沒有首長職位時，任何機關首長；測試階段的測試人員 */
export function canCountersignAt(policy: Policy, d: GovDerivation, person: string, organ: string, t: string): boolean {
  if (testerAt(policy, d, person, t)) return true;
  const heads = policy.offices.filter((o) => o.head && !o.abolished);
  const own = heads.filter((o) => o.organ === organ);
  return (own.length ? own : heads).some((o) => {
    const h = holdsAt(d, person, o.id, t);
    return !!h && !h.caretaker;
  });
}

/** 某人在時間 t 擔任的所有職位 */
export function rolesAt(d: GovDerivation, person: string, t: string): Array<{ office: string; caretaker: boolean; until?: string }> {
  const offices = [...new Set(d.tenures.filter((x) => x.person === person).map((x) => x.office))];
  return offices.flatMap((office) => {
    const h = holdsAt(d, person, office, t);
    return h ? [{ office, caretaker: h.caretaker, until: h.tenure.until }] : [];
  });
}

/** 現任名單（時間 t），依 Policy 職位順序 */
export function holdersAt(
  policy: Policy,
  d: GovDerivation,
  t: string,
): Array<{ office: Office; person: string; name?: string; caretaker: boolean; until?: string }> {
  return policy.offices.flatMap((office) =>
    [...new Set(d.tenures.filter((x) => x.office === office.id).map((x) => x.person))].flatMap((person) => {
      const h = holdsAt(d, person, office.id, t);
      return h ? [{ office, person, name: h.tenure.name, caretaker: h.caretaker, until: h.tenure.until }] : [];
    }),
  );
}

/** 等待同意的任命（例：已提名、議會還沒同意） */
export function pendingAppointmentsOf(d: GovDerivation): Array<{ id: string; office: string; person: string; name?: string; until?: string; by: string }> {
  return d.events
    .filter((c) => c.valid && c.pending && c.event.type === 'gov.appoint')
    .map((c) => ({
      id: c.id,
      office: str(c.event, 'office'),
      person: str(c.event, 'person'),
      name: str(c.event, 'name') || undefined,
      until: str(c.event, 'until') || undefined,
      by: c.event.actor,
    }));
}

// ---------- 推導 ----------

/**
 * Policy 設定了學校帳號登入時，職位只能由學校帳號（person:google:）擔任：
 * 裝置身分碼只證明「同一把鑰匙」，換裝置就變成另一個人，不能拿來任職。
 */
export function holderProblem(policy: Policy, person: string, officeId: string): string | null {
  if (policy.identity?.google && !person.startsWith('person:google:')) return `${officeLabel(policy, officeId)}必須由學校 Google 帳號擔任，不能用裝置身分碼`;
  return null;
}

const str = (e: SignedEvent, k: string) => (typeof e.body[k] === 'string' ? (e.body[k] as string).trim() : '');
const validDate = (s: string) => !!s && !Number.isNaN(ms(s));

export interface Holder {
  office: string;
  person: string;
  /** 顯示用姓名，選填 */
  name?: string;
  until?: string;
}

function readHolders(e: SignedEvent): Holder[] | null {
  const h = e.body.holders;
  if (!Array.isArray(h)) return null;
  const out: Holder[] = [];
  for (const x of h) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
    const r = x as Record<string, unknown>;
    if (typeof r.office !== 'string' || typeof r.person !== 'string') return null;
    out.push({
      office: r.office,
      person: r.person,
      name: typeof r.name === 'string' ? r.name : undefined,
      until: typeof r.until === 'string' ? r.until : undefined,
    });
  }
  return out;
}

export function deriveGovernance(ledger: Ledger, trust?: IdentityTrust): GovDerivation {
  const pid = policyId(ledger.policy);
  // 職務更動會改這份；從啟用時的 Policy 複製一份開始
  let policy: Policy = JSON.parse(JSON.stringify(ledger.policy));
  const accounts = ledgerAccounts(ledger);
  const bindings = bindingsOf(ledger.events, policy, trust, accounts);
  const d: GovDerivation = {
    policyId: pid,
    policyProblems: policyProblems(policy),
    active: false,
    awaitingEndorsement: [],
    tenures: [],
    events: [],
    bindings,
    policy,
    awaitingCountersign: [],
  };
  const byId = new Map<string, SignedEvent>();
  for (const e of ledger.events) byId.set(eventId(e), e);
  const checks = new Map<string, GovCheck>();

  let genesis: { id: string; at: string; holders: Holder[]; endorsed: Set<string> } | undefined;
  const pendingAppointments = new Map<string, { office: Office; person: string; name?: string; until?: string }>();
  /** 等待首長背書：背書時執行 apply，回傳問題或 null */
  const pendingCountersign = new Map<string, Countersign & { apply: (at: string) => string | null }>();

  /** 讓一段任期生效；單一席次的職位由繼任者取代，多席次的先擠掉看守者 */
  const seat = (office: Office, person: string, name: string | undefined, until: string | undefined, at: string, by: string): string | null => {
    const current = d.tenures.filter((x) => x.office === office.id && !x.ended && ms(x.from) <= ms(at));
    if (current.some((x) => x.person === person && !(x.until && ms(x.until) < ms(at)))) return '這個人已經擔任這個職位';
    if (office.seats === 1) {
      for (const x of current) x.ended = { at, reason: '由繼任者接任', by };
    } else if (office.seats) {
      const caretakers = current.filter((x) => x.until && ms(x.until) < ms(at));
      const serving = current.length - caretakers.length;
      if (serving >= office.seats) return `${officeLabel(policy, office.id)}席次已滿（${office.seats} 席）`;
      for (const x of caretakers.slice(0, Math.max(0, current.length + 1 - office.seats))) x.ended = { at, reason: '由繼任者接任', by };
      for (const x of current) if (x.person === person && !x.ended) x.ended = { at, reason: '連任', by };
    } else {
      for (const x of current) if (x.person === person) x.ended = { at, reason: '連任', by };
    }
    d.tenures.push({ id: by, office: office.id, person, name, from: at, until });
    return null;
  };

  /** 行為人在 t 是否以非看守身分擔任 offices 其中之一 */
  const actingAs = (person: string, offices: string[], t: string) =>
    testerAt(policy, d, person, t) ||
    offices.some((o) => {
      const h = holdsAt(d, person, o, t);
      return h && !h.caretaker;
    });

  /**
   * 行為人憑哪些職位可以做這件事：offices 是該職位規定的有權者，power 是「不受職位限制」的權限（例：管理任免）。
   * 回傳 null 表示沒有權限；endorse 表示憑的每個職位都設定了這類更動要首長背書。
   */
  const grants = (person: string, offices: string[], power: Power, kind: EndorseKind, t: string): { endorse: boolean } | null => {
    if (testerAt(policy, d, person, t)) return { endorse: false };
    const via = rolesAt(d, person, t)
      .filter((r) => !r.caretaker)
      .map((r) => officeOf(policy, r.office))
      .filter((o): o is Office => !!o && !o.abolished && !o.tester && (offices.includes(o.id) || o.powers.includes(power)));
    if (!via.length) return null;
    return { endorse: via.every((o) => o.endorse?.includes(kind)) };
  };
  const canCountersign = (person: string, organ: string, t: string) => canCountersignAt(policy, d, person, organ, t);

  /** 職務更動：回傳更動後的 Policy 或問題 */
  const amend = (e: SignedEvent, at: string): { next: Policy; organ: string; office?: string } | { problem: string } => {
    const op = str(e, 'op');
    if (op === 'abolish') {
      const o = officeOf(policy, str(e, 'office'));
      if (!o || o.abolished) return { problem: '要裁撤的職位不存在' };
      if (o.tester) return { problem: '測試人員不能裁撤；測試階段結束後自動失效' };
      return { next: { ...policy, offices: policy.offices.map((x) => (x.id === o.id ? { ...x, abolished: at } : x)) }, organ: o.organ, office: o.id };
    }
    if (op === 'organ') {
      const g = e.body.organ as unknown as Organ | undefined;
      if (!g || typeof g !== 'object' || typeof g.id !== 'string' || typeof g.name !== 'string' || !g.name.trim()) return { problem: '機關格式不正確（body.organ）' };
      const name = g.name.trim();
      const basis = g.basis ? { basis: String(g.basis) } : {};
      const old = organOf(policy, g.id);
      let next: Policy;
      if (old) {
        if (old.id === 'testing') return { problem: '測試人員機關不能修改' };
        // 改名：舊名稱記在 formerNames，改名前的公文仍對得上這個機關
        const formerNames = old.name === name ? old.formerNames : [...(old.formerNames ?? []), { name: old.name, until: at }];
        const organ: Organ = { id: old.id, name, ...basis, ...(formerNames?.length ? { formerNames } : {}) };
        if (canonicalize(organ as never) === canonicalize(old as never)) return { problem: '機關沒有任何改動' };
        next = { ...policy, organs: policy.organs.map((x) => (x.id === old.id ? organ : x)), offices: renameOrganOffices(policy.offices, old.id, old.name, name) };
      } else next = { ...policy, organs: [...policy.organs, { id: g.id, name, ...basis }] };
      const problems = policyProblems(next);
      return problems.length ? { problem: problems[0] } : { next, organ: g.id };
    }
    if (op === 'office') {
      const o = e.body.office as unknown as Office | undefined;
      if (!o || typeof o !== 'object' || typeof o.id !== 'string' || typeof o.organ !== 'string') return { problem: '職位格式不正確（body.office）' };
      const old = officeOf(policy, o.id);
      if (old?.abolished) return { problem: '這個職位已經裁撤' };
      if (old && old.organ !== o.organ) return { problem: '啟用後不能把職位移到別的機關；請新增職位後裁撤舊的' };
      if (o.tester || old?.tester) return { problem: '測試人員職位不能修改' };
      if (o.abolished) return { problem: '裁撤請用 abolish' };
      const clean: Office = {
        id: o.id,
        organ: o.organ,
        name: String(o.name ?? '').trim(),
        powers: Array.isArray(o.powers) ? o.powers.filter((p) => (POWERS as readonly string[]).includes(p)) : [],
        appointBy: Array.isArray(o.appointBy) ? o.appointBy.map(String) : [],
        ...(o.seats ? { seats: Number(o.seats) } : {}),
        ...(o.head ? { head: true } : {}),
        ...(o.caretakerPowers?.length ? { caretakerPowers: o.caretakerPowers } : {}),
        ...(o.consentBy?.length ? { consentBy: o.consentBy.map(String) } : {}),
        ...(o.consentLabel ? { consentLabel: String(o.consentLabel) } : {}),
        ...(o.dismissBy?.length ? { dismissBy: o.dismissBy.map(String) } : {}),
        ...(o.termRequired ? { termRequired: true } : {}),
        ...(o.basis ? { basis: String(o.basis) } : {}),
        ...(o.endorse?.length ? { endorse: o.endorse } : {}),
        ...(typeof o.account === 'string' && o.account.trim() ? { account: o.account.trim().toLowerCase() } : {}),
      };
      if (!clean.name) return { problem: '職位名稱不能空白' };
      const next = { ...policy, offices: old ? policy.offices.map((x) => (x.id === o.id ? clean : x)) : [...policy.offices, clean] };
      const problems = policyProblems(next);
      return problems.length ? { problem: problems[0] } : { next, organ: o.organ, office: o.id };
    }
    return { problem: '不支援的職務更動（body.op）' };
  };
  const applyAmend = (e: SignedEvent, id: string, at: string): string | null => {
    const r = amend(e, at);
    if ('problem' in r) return r.problem;
    policy = r.next;
    d.policy = policy;
    if (str(e, 'op') === 'abolish') {
      for (const x of d.tenures) if (x.office === r.office && !x.ended) x.ended = { at, reason: '職位裁撤', by: id };
    } else if (r.office && (officeOf(policy, r.office)?.account || d.tenures.some((x) => x.office === r.office && x.id.endsWith('#account'))))
      seatAccount(officeOf(policy, r.office)!, at, id);
    return null;
  };

  /**
   * 誰要確認啟用名單：名單上的機關首長；名單上沒有首長時（例：測試階段只列測試人員），由名單上的測試人員確認。
   * 測試人員只能在測試階段內發起或確認。
   */
  const endorsers = (holders: Holder[], t: string) => {
    const heads = holders.filter((h) => officeOf(policy, h.office)?.head);
    if (heads.length) return heads;
    const inTesting = !!policy.testing && ms(t) < ms(policy.testing.until);
    return inTesting ? holders.filter((h) => officeOf(policy, h.office)?.tester) : [];
  };
  /** 機關帳號：用這個 email 登入（綁定）的人擔任這個職位；email 換掉時前一個帳號的任期結束 */
  const seatAccount = (office: Office, at: string, by: string) => {
    for (const x of d.tenures)
      if (x.office === office.id && !x.ended && bindings.get(x.person)?.claims.email?.toLowerCase() !== office.account) x.ended = { at, reason: '機關帳號更換', by };
    if (!office.account || office.abolished) return;
    for (const [person, b] of bindings)
      if (b.claims.email?.toLowerCase() === office.account && !d.tenures.some((x) => x.office === office.id && x.person === person && !x.ended))
        d.tenures.push({ id: `${by}#account`, office: office.id, person, name: b.claims.name, from: at });
  };
  const activate = (t: string) => {
    if (!genesis || d.active || !endorsers(genesis.holders, t).every((h) => genesis!.endorsed.has(h.person))) return;
    d.active = true;
    d.activeAt = t;
    for (const [i, h] of genesis.holders.entries())
      d.tenures.push({ id: `${genesis.id}#${i}`, office: h.office, person: h.person, name: h.name, from: t, until: h.until });
    for (const o of policy.offices) if (o.account) seatAccount(o, t, genesis.id);
    checks.get(genesis.id)!.pending = false;
  };

  for (const id of orderEvents(byId)) {
    const e = byId.get(id)!;
    const c: GovCheck = { id, event: e, valid: true };
    checks.set(id, c);
    d.events.push(c);
    const fail = (problem: string) => Object.assign(c, { valid: false, problem });
    const t = effectiveTime(e);

    // 身分綁定已經在前面一次驗完，這裡只記錄結果
    if (e.type === 'gov.bind') {
      const r = bindProblem(e, policy, trust, accounts);
      if ('problem' in r) fail(r.problem);
      continue;
    }

    const basic =
      e.v !== PROTOCOL_VERSION
        ? `不支援的協定版本 ${e.v}`
        : !(GOV_EVENT_TYPES as readonly string[]).includes(e.type)
          ? `不是治理事件：${e.type}`
          : !verifyEventSignature(e)
            ? '簽章無效'
            : e.witness && !verifyWitness(e)
              ? '中繼見證簽章無效'
              : actorKeyProblem(e.actor, e.actorKey, bindings) ?? (!validDate(t) ? '時間格式不正確' : null);
    if (basic) {
      fail(basic);
      continue;
    }
    if (e.prev.some((p) => !byId.has(p))) {
      fail('缺少前一筆事件（prev）');
      continue;
    }
    // 與公文事件不同：前一筆治理事件無效不會連帶讓後面的事件無效（它只是沒有效果），
    // 否則任何人送進一筆無效事件就能讓整個帳本後續都失效。prev 只用來決定順序。

    if (e.type === 'gov.genesis') {
      if (genesis) fail('同一個帳本只能有一筆啟用事件');
      else if (e.prev.length) fail('啟用事件不能有 prev');
      else if (e.subject !== pid || str(e, 'policy') !== pid) fail('啟用事件引用的 Policy 和帳本不同');
      else if (d.policyProblems.length) fail(`Policy 有問題：${d.policyProblems[0]}`);
      else {
        const holders = readHolders(e);
        const problem = !holders
          ? '啟用名單格式不正確（body.holders）'
          : holders.map((h) => {
              const o = officeOf(policy, h.office);
              if (!o) return `職位 ${h.office} 不存在`;
              if (o.account) return `${officeLabel(policy, o.id)}是機關帳號，用 ${o.account} 登入就自動擔任，不用列在啟用名單`;
              if (o.termRequired && !validDate(h.until ?? '')) return `${officeLabel(policy, o.id)}必須寫明任期屆滿日`;
              const hp = holderProblem(policy, h.person, o.id);
              if (hp) return hp;
              if (o.seats && holders.filter((x) => x.office === h.office).length > o.seats) return `${officeLabel(policy, o.id)}超過 ${o.seats} 席`;
              return null;
            }).find(Boolean) ??
            (!endorsers(holders!, t).length
              ? '啟用名單至少要有一位機關首長（測試階段可以只有測試人員）'
              : !endorsers(holders!, t).some((h) => h.person === e.actor)
                ? '啟用事件必須由名單上的機關首長簽署（名單上沒有首長時，由測試人員簽署）'
                : null);
        if (problem) fail(problem);
        else {
          genesis = { id, at: t, holders: holders!, endorsed: new Set([e.actor]) };
          d.ledgerId = id;
          c.pending = true;
          // 需要確認的人只有發起者自己時，啟用立即生效
          activate(t);
        }
      }
    } else if (!genesis) {
      fail('找不到有效的啟用事件');
    } else if (e.subject !== genesis.id) {
      fail('事件屬於另一個治理帳本');
    } else if (e.type === 'gov.endorse') {
      if (!endorsers(genesis.holders, t).some((h) => h.person === e.actor)) fail('只有啟用名單上的機關首長可以確認（名單上沒有首長時是測試人員）');
      else if (genesis.endorsed.has(e.actor) || d.active) c.noEffect = true;
      else genesis.endorsed.add(e.actor);
      if (c.valid) activate(t);
    } else if (!d.active) {
      fail('啟用還沒有完成所有首長的確認');
    } else if (e.type === 'gov.appoint') {
      const office = officeOf(policy, str(e, 'office'));
      const person = str(e, 'person');
      const until = str(e, 'until') || undefined;
      const name = str(e, 'name') || undefined;
      const via = office && grants(e.actor, office.appointBy, 'personnel.manage', 'personnel', t);
      /** 任命生效（需要議會同意的先等同意） */
      const apply = (at: string): string | null => {
        if (office!.consentBy?.length) {
          pendingAppointments.set(id, { office: office!, person, name, until });
          c.pending = true;
          return null;
        }
        c.pending = false;
        return seat(office!, person, name, until, at, id);
      };
      if (!office || office.abolished) fail(office ? '這個職位已經裁撤' : '任命的職位不存在（body.office）');
      else if (office.account) fail(`${officeLabel(policy, office.id)}是機關帳號，用 ${office.account} 登入就自動擔任，不用任命`);
      else if (!/^person:/.test(person)) fail('任命必須寫明被任命者（body.person）');
      else if (holderProblem(policy, person, office.id)) fail(holderProblem(policy, person, office.id)!);
      else if (office.termRequired && !validDate(until ?? '')) fail(`${officeLabel(policy, office.id)}必須寫明任期屆滿日（body.until）`);
      else if (!via) fail(`只有${office.appointBy.map((o) => officeLabel(policy, o)).join('、') || '有「管理任免」權限的人'}可以任命${officeLabel(policy, office.id)}`);
      else if (via.endorse) {
        pendingCountersign.set(id, { id, type: 'gov.appoint', by: e.actor, office: office.id, organ: office.organ, apply });
        c.pending = true;
      } else {
        const p = apply(t);
        if (p) fail(p);
      }
    } else if (e.type === 'gov.consent') {
      const ref = str(e, 'appointment');
      const a = pendingAppointments.get(ref);
      if (!a) fail('找不到等待同意的任命（body.appointment）');
      else if (!str(e, 'resolution')) fail('同意必須寫明依據的會議決議（body.resolution）');
      else if (!actingAs(e.actor, a.office.consentBy!, t)) fail(`只有${a.office.consentBy!.map((o) => officeLabel(policy, o)).join('、')}可以宣告${a.office.consentLabel ?? '同意'}`);
      else {
        const p = seat(a.office, a.person, a.name, a.until, t, ref);
        if (p) fail(p);
        else {
          pendingAppointments.delete(ref);
          checks.get(ref)!.pending = false;
        }
      }
    } else if (e.type === 'gov.resign') {
      const officeId = str(e, 'office');
      const h = holdsAt(d, e.actor, officeId, t);
      if (!h) fail('辭職者目前沒有擔任這個職位（辭職只能由本人簽署）');
      else h.tenure.ended = { at: t, reason: '辭職', by: id };
    } else if (e.type === 'gov.dismiss') {
      const office = officeOf(policy, str(e, 'office'));
      const reason = str(e, 'reason');
      const via = office && grants(e.actor, office.dismissBy ?? [], 'personnel.manage', 'personnel', t);
      const apply = (at: string): string | null => {
        const h = holdsAt(d, str(e, 'person'), office!.id, at);
        if (!h) return '被免職者目前沒有擔任這個職位';
        h.tenure.ended = { at, reason: `免職：${reason}`, by: id };
        c.pending = false;
        return null;
      };
      if (!office) fail('職位不存在（body.office）');
      else if (!reason) fail('免職必須附理由（body.reason）');
      else if (!via)
        fail(office.dismissBy?.length ? `只有${office.dismissBy.map((o) => officeLabel(policy, o)).join('、')}可以免職${officeLabel(policy, office.id)}` : `${officeLabel(policy, office.id)}不能被免職`);
      else if (!holdsAt(d, str(e, 'person'), office.id, t)) fail('被免職者目前沒有擔任這個職位');
      else if (via.endorse) {
        pendingCountersign.set(id, { id, type: 'gov.dismiss', by: e.actor, office: office.id, organ: office.organ, apply });
        c.pending = true;
      } else apply(t);
    } else if (e.type === 'gov.amend') {
      const via = grants(e.actor, [], 'office.manage', 'office', t);
      const check = amend(e, t);
      if (!via) fail('只有有「增刪職務」權限的人可以更動職務');
      else if ('problem' in check) fail(check.problem);
      else if (via.endorse) {
        pendingCountersign.set(id, { id, type: 'gov.amend', by: e.actor, office: check.office, organ: check.organ, apply: (at) => {
          const p = applyAmend(e, id, at);
          if (!p) c.pending = false;
          return p;
        } });
        c.pending = true;
      } else applyAmend(e, id, t);
    } else if (e.type === 'gov.countersign') {
      const ref = str(e, 'event');
      const target = pendingCountersign.get(ref);
      if (!target) fail('找不到等待背書的更動（body.event）');
      else if (!canCountersign(e.actor, target.organ, t)) fail(`只有${organOf(policy, target.organ)?.name ?? ''}的機關首長可以背書`);
      else {
        const p = target.apply(t);
        if (p) fail(p);
        else pendingCountersign.delete(ref);
      }
    }
  }

  d.awaitingCountersign = [...pendingCountersign.values()].map(({ apply: _apply, ...x }) => x);
  if (genesis && !d.active)
    d.awaitingEndorsement = endorsers(genesis.holders, genesis.at)
      .filter((h) => !genesis!.endorsed.has(h.person))
      .map((h) => ({ office: h.office, person: h.person }));
  return d;
}

// ---------- 建立與合併 ----------

/** 帳本目前的末端事件，作為下一筆治理事件的 prev */
function govHeads(events: SignedEvent[]): string[] {
  // 身分綁定不在帳本的事件鏈上
  const chain = events.filter((e) => e.type !== 'gov.bind');
  const referenced = new Set(chain.flatMap((e) => e.prev));
  return chain.map(eventId).filter((id) => !referenced.has(id)).sort();
}

export function createGenesis(policy: Policy, holders: Holder[], actor: string, key: KeyPair, now: string): Ledger {
  const pid = policyId(policy);
  const genesis = signEvent(
    {
      type: 'gov.genesis',
      subject: pid,
      actor,
      prev: [],
      claimedAt: now,
      body: {
        policy: pid,
        holders: holders.map((h) => ({ office: h.office, person: h.person, ...(h.name ? { name: h.name } : {}), ...(h.until ? { until: h.until } : {}) })),
      },
    },
    key,
  );
  return { policy, events: [genesis] };
}

export function appendGovEvent(
  ledger: Ledger,
  e: { type: Exclude<GovEventType, 'gov.genesis' | 'gov.bind'>; actor: string; asRole?: string; claimedAt: string; body?: UnsignedEvent['body'] },
  key: KeyPair,
): Ledger {
  const ledgerId = ledger.events.find((x) => x.type === 'gov.genesis' && x.prev.length === 0);
  if (!ledgerId) throw new Error('帳本沒有啟用事件');
  const signed = signEvent({ ...e, subject: eventId(ledgerId), prev: govHeads(ledger.events), body: e.body ?? {} }, key);
  return mergeLedger(ledger, { policy: ledger.policy, events: [signed] });
}

/** 治理帳本檔（.sggov）：Policy 與全部治理事件，任何人都可以重算出同樣的現任名單 */
export const LEDGER_EXT = 'sggov';

export function writeLedger(l: Ledger): string {
  return canonicalize({ v: PROTOCOL_VERSION, type: 'studentgov.ledger', policy: l.policy, events: l.events });
}

export function readLedger(text: string): Ledger {
  let raw: { type?: unknown; policy?: unknown; events?: unknown };
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('不是有效的治理帳本（JSON 格式錯誤）');
  }
  if (raw?.type !== 'studentgov.ledger' || !raw.policy || !Array.isArray(raw.events)) throw new Error('不是 StudentGov 治理帳本');
  return { policy: raw.policy as Policy, events: raw.events as SignedEvent[] };
}

/** 把身分綁定加進帳本（同一筆不會重複） */
export function addBinding(ledger: Ledger, bind: SignedEvent): Ledger {
  return mergeLedger(ledger, { policy: ledger.policy, events: [bind] });
}

/** 合併兩份帳本（例：其他機關傳來的任命紀錄）；Policy 必須相同 */
export function mergeLedger(a: Ledger, b: Ledger): Ledger {
  if (policyId(a.policy) !== policyId(b.policy)) throw new Error('兩份帳本採用的 Policy 不同，不能合併');
  const all = new Map(a.events.map((e) => [eventId(e), e]));
  for (const e of b.events) if (!all.has(eventId(e)) || (e.witness && !all.get(eventId(e))!.witness)) all.set(eventId(e), e);
  return { policy: a.policy, events: [...all.values()] };
}
