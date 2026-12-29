import { officeLabel, officeOf } from './policy';
import type { EndorseKind, Office, Policy, Power } from './policy';

/**
 * 人事：任命、議會同意、辭職、免職、首長背書（使用者 2026-12-28 決定，見人事討論文件）。
 *
 * 和啟用一樣，紀錄由伺服器依登入的帳號寫入，能不能做只看帳號（checkPersonnelOp）；
 * 任期（Tenure）不另外存，一律由 applyPersonnel() 照紀錄順序重算。人一律用學校 email 指定，
 * 對方不用先登入過，之後用那個帳號登入就對上。
 *
 * 規則：
 * - 任命照職位的「由誰任命」；有「管理任免」權限的人（預設是管理員）可以「代為登錄」任何職位，紀錄上會標出來。
 * - 免職要附理由與依據；管理員可以免職任何職位，包括法規沒寫可以免職的（使用者 2026-12-28）。
 * - 擔任者的職位設定了「任免要首長背書」時，先等背書；背書可以拒絕，簽的人可以撤回。
 * - 要議會同意的職位，背書（若需要）之後等「宣告同意」；也可以宣告不同意，提名的人可以撤回提名。
 * - 任期屆滿、繼任者還沒上任時是看守：只剩看守權限，沒有期限（使用者 2026-12-28）。
 */

export const PERSONNEL_RECORD_TYPES = [
  'gov.appoint',
  'gov.consent',
  'gov.consent.deny',
  'gov.withdraw',
  'gov.resign',
  'gov.dismiss',
  'gov.countersign',
  'gov.countersign.reject',
  'gov.name.set',
  'gov.roster.set',
] as const;
export type PersonnelRecordType = (typeof PERSONNEL_RECORD_TYPES)[number];

export const PERSONNEL_RECORD_LABELS: Record<PersonnelRecordType, string> = {
  'gov.appoint': '任命',
  'gov.consent': '宣告同意',
  'gov.consent.deny': '宣告不同意',
  'gov.withdraw': '撤回',
  'gov.resign': '辭職',
  'gov.dismiss': '免職',
  'gov.countersign': '首長背書',
  'gov.countersign.reject': '拒絕背書',
  'gov.name.set': '設定顯示名稱',
  'gov.roster.set': '更新議事名冊',
};

/** 議事名冊上的一位：用學校 email 對上登入的帳號 */
export interface RosterMember {
  email: string;
  name?: string;
}

/**
 * 議事名冊帶進人事（使用者 2026-12-28「把議員名單直接接到人事讓他們有身份組」）：
 * 名冊上的人擔任這個機關標了「成員」的職位（學生議會是學生議員），沒有任期，從名冊拿掉就卸任。
 */
export interface RosterState {
  office: string;
  members: RosterMember[];
  at: string;
  by: PersonRef;
}

/** 一段任期 */
export interface Tenure {
  /** 啟用名單是 setup:<第幾次啟用>#<序號>，任命是紀錄編號 */
  id: string;
  office: string;
  /** 小寫 */
  email: string;
  name?: string;
  /** 開始（ISO）；公告當選時可以填就職日，就職日之前還不算在任 */
  from: string;
  /** 任期屆滿（ISO）；過了還沒有人接任就是看守 */
  until?: string;
  /** 依據（公文字號、會議決議） */
  basis?: string;
  /** 不是由法定的任命者，而是由有「管理任免」權限的人代為登錄 */
  proxy?: boolean;
  /** 卸任；at 可以在未來（辭職填了生效日） */
  ended?: { at: string; reason: string; n?: number };
}

export interface PersonRef {
  actor: string;
  email?: string;
  name?: string;
}

/** 還沒生效的任命或免職 */
export interface Pending {
  /** 任命或免職那筆紀錄的編號 */
  n: number;
  type: 'gov.appoint' | 'gov.dismiss';
  /** 等首長背書，或（任命）等議會宣告同意 */
  stage: 'countersign' | 'consent';
  office: string;
  organ: string;
  email: string;
  name?: string;
  until?: string;
  /** 就職日 */
  start?: string;
  basis?: string;
  /** 免職理由 */
  reason?: string;
  proxy?: boolean;
  by: PersonRef;
  at: string;
}

/** 人事紀錄的結果：沒有生效就結束的提名、免職 */
export interface PendingOutcome {
  n: number;
  /** abolished：職位在等待中被裁撤 */
  outcome: 'denied' | 'withdrawn' | 'rejected' | 'abolished';
  at: string;
  by: PersonRef;
  reason?: string;
}

export interface PersonnelState {
  tenures: Tenure[];
  pending: Pending[];
  closed: PendingOutcome[];
  /** 公職人員的顯示名稱（email → 名稱）；本人、管理任免的人、機關首長可以設定 */
  names: Record<string, string>;
  /** 各機關的議事名冊（機關 id → 名冊） */
  rosters: Record<string, RosterState>;
}

const ms = (iso: string) => Date.parse(iso);
const iso = (t: number) => new Date(t).toISOString();
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const lower = (s: unknown) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

/** 這段任期在 t 時算不算在任（含看守） */
export const holdsAt = (x: Tenure, t: number) => ms(x.from) <= t && (!x.ended || ms(x.ended.at) > t);
/** 在任，但任期已經屆滿：看守 */
export const caretakerAt = (x: Tenure, t: number) => holdsAt(x, t) && !!x.until && ms(x.until) <= t;

/** 某人在 t 時擔任這個職位的任期 */
export const tenureOf = (tenures: Tenure[], office: string, email: string, t: number) => tenures.find((x) => x.office === office && x.email === email && holdsAt(x, t));

/** 某個職位在 t 時的擔任者（含看守） */
export const holdersOf = (tenures: Tenure[], office: string, t: number) => tenures.filter((x) => x.office === office && holdsAt(x, t));

/**
 * 讓一段任期生效。單一席次的職位由新人接任（前任同時卸任）；多席次的職位先擠掉看守的人，
 * 還是滿的就不行；同一個人再被任命一次是連任。回傳問題或 null，不改 tenures。
 */
export function seatProblem(policy: Policy, tenures: Tenure[], office: Office, email: string, fromMs: number): string | null {
  const current = holdersOf(tenures, office.id, fromMs).concat(tenures.filter((x) => x.office === office.id && !x.ended && ms(x.from) > fromMs));
  if (current.some((x) => x.email === email && !caretakerAt(x, fromMs))) return `這個人已經擔任${officeLabel(policy, office.id)}`;
  if (office.seats && office.seats > 1) {
    const serving = current.filter((x) => x.email !== email && !caretakerAt(x, fromMs)).length;
    if (serving >= office.seats) return `${officeLabel(policy, office.id)}只有 ${office.seats} 席，已經滿了`;
  }
  return null;
}

/** 照 seatProblem 的規則讓任期生效（呼叫前已經檢查過） */
export function seat(tenures: Tenure[], office: Office, t: Omit<Tenure, 'office'>, n?: number): Tenure[] {
  const fromMs = ms(t.from);
  const end = (x: Tenure, reason: string): Tenure => ({ ...x, ended: { at: t.from, reason, ...(n ? { n } : {}) } });
  const current = (x: Tenure) => x.office === office.id && (holdsAt(x, fromMs) || (!x.ended && ms(x.from) > fromMs));
  let out = tenures.map((x) => (current(x) && x.email === t.email ? end(x, '連任') : x));
  if (office.seats === 1) out = out.map((x) => (current(x) ? end(x, '由繼任者接任') : x));
  else if (office.seats) {
    const others = out.filter(current);
    const over = others.length + 1 - office.seats;
    // 先擠掉看守的人（任期屆滿最早的先）
    const caretakers = others.filter((x) => caretakerAt(x, fromMs)).sort((a, b) => ms(a.until!) - ms(b.until!));
    const drop = new Set(caretakers.slice(0, Math.max(0, over)).map((x) => x.id));
    out = out.map((x) => (drop.has(x.id) ? end(x, '由繼任者接任') : x));
  }
  return [...out, { ...t, office: office.id }];
}

// ---------- 誰能做什麼 ----------

/** 一個人擔任的職位（rolesOf 算的），這裡只需要這幾項 */
export interface RoleView {
  offices: Array<{ office: string; caretaker: boolean }>;
  tester: boolean;
}

const serving = (policy: Policy, r: RoleView) =>
  r.offices.filter((o) => !o.caretaker).map((o) => officeOf(policy, o.office)).filter((o): o is Office => !!o && !o.abolished && !o.tester);

/**
 * 憑什麼可以做一件任免：offices 是職位規定的有權者（例：由誰任命）。
 * - 測試人員：都可以，不用背書。
 * - 擔任規定的職位：可以；憑的每個職位都設定了「任免要首長背書」時要背書。
 * - 不是規定的人，但有「管理任免」權限：代為登錄（proxy）。
 */
export function personnelRight(
  policy: Policy,
  r: RoleView,
  offices: string[],
  kind: EndorseKind = 'personnel',
  power: Power = 'personnel.manage',
): { proxy: boolean; endorse: boolean } | null {
  if (r.tester) return { proxy: !r.offices.some((o) => offices.includes(o.office)), endorse: false };
  const mine = serving(policy, r);
  const lawful = mine.filter((o) => offices.includes(o.id));
  if (lawful.length) return { proxy: false, endorse: lawful.every((o) => o.endorse?.includes(kind)) };
  const managers = mine.filter((o) => o.powers.includes(power));
  if (managers.length) return { proxy: true, endorse: managers.every((o) => o.endorse?.includes(kind)) };
  return null;
}

/** 能替這個機關的更動背書：該機關的現任首長；機關沒有首長職位時（例：中央管理），任何機關首長；測試人員 */
export function canCountersign(policy: Policy, r: RoleView, organ: string): boolean {
  if (r.tester) return true;
  const heads = policy.offices.filter((o) => o.head && !o.abolished);
  const own = heads.filter((o) => o.organ === organ);
  const ok = new Set((own.length ? own : heads).map((o) => o.id));
  return r.offices.some((o) => !o.caretaker && ok.has(o.office));
}

// ---------- 檢查與套用 ----------

export interface PersonnelRecord {
  n: number;
  type: PersonnelRecordType;
  actor: string;
  email?: string;
  name?: string;
  at: string;
  body: Record<string, unknown>;
}

export interface PersonnelCtx {
  policy: Policy;
  state: PersonnelState;
  roles: RoleView;
  /** 簽的人（小寫 email） */
  email: string;
  nowMs: number;
}

const optDate = (v: unknown): number | null | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const t = typeof v === 'string' ? ms(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** 任命的內容 */
function appointProblem(policy: Policy, body: Record<string, unknown>, nowMs: number): { office: Office; email: string } | { problem: string } {
  const office = officeOf(policy, str(body.office, 200));
  if (!office || office.abolished) return { problem: office ? '這個職位已經裁撤' : '職位不存在' };
  const label = officeLabel(policy, office.id);
  if (office.account) return { problem: `${label}是機關帳號，用機關帳號登入就自動擔任，不用任命` };
  const email = lower(body.email);
  if (!EMAIL.test(email) || email !== body.email) return { problem: '請填被任命者的學校 email（小寫）' };
  if (body.name !== undefined && (typeof body.name !== 'string' || body.name.length > 40)) return { problem: '姓名最多 40 字' };
  const until = optDate(body.until);
  if (until === null) return { problem: '任期屆滿日格式不正確' };
  if (until !== undefined && until <= nowMs) return { problem: '任期屆滿日要在今天之後' };
  if (office.termRequired && until === undefined) return { problem: `${label}要寫任期屆滿日` };
  const start = optDate(body.start);
  if (start === null) return { problem: '就職日格式不正確' };
  if (start !== undefined && until !== undefined && start >= until) return { problem: '就職日要在任期屆滿日之前' };
  if (body.basis !== undefined && (typeof body.basis !== 'string' || body.basis.length > 200)) return { problem: '依據最多 200 字' };
  return { office, email };
}

const pendingOf = (s: PersonnelState, n: unknown) => (typeof n === 'number' ? s.pending.find((p) => p.n === n) : undefined);

/** 能不能做這個人事動作；可以就回 null */
export function checkPersonnelOp(type: PersonnelRecordType, body: Record<string, unknown>, c: PersonnelCtx): string | null {
  const { policy, state, roles, email, nowMs } = c;
  switch (type) {
    case 'gov.appoint': {
      const a = appointProblem(policy, body, nowMs);
      if ('problem' in a) return a.problem;
      // 議員名單以議事為主（使用者 2026-12-29）：這個職位只由議事名冊帶進來
      if (rosterManaged(policy, a.office.id)) return `${officeLabel(policy, a.office.id)}請在議事的議員名單加入`;
      const right = personnelRight(policy, roles, a.office.appointBy);
      if (!right) {
        const by = a.office.appointBy.map((o) => officeLabel(policy, o)).join('、');
        return `只有${by || '有「管理任免」權限的人'}可以任命${officeLabel(policy, a.office.id)}`;
      }
      if (state.pending.some((p) => p.type === 'gov.appoint' && p.office === a.office.id && p.email === a.email)) return '這個人已經有一筆等待中的任命';
      const start = optDate(body.start);
      return seatProblem(policy, state.tenures, a.office, a.email, Math.max(nowMs, start ?? nowMs));
    }
    case 'gov.consent':
    case 'gov.consent.deny': {
      const p = pendingOf(state, body.appointment);
      if (!p || p.type !== 'gov.appoint') return '找不到這筆任命';
      if (p.stage !== 'consent') return '這筆任命還在等首長背書';
      const office = officeOf(policy, p.office)!;
      if (!personnelRight(policy, roles, office.consentBy ?? [])) return `只有${(office.consentBy ?? []).map((o) => officeLabel(policy, o)).join('、')}可以宣告${office.consentLabel ?? '同意'}結果`;
      const resolution = str(body.resolution, 501);
      if (!resolution) return '請寫依據的會議決議（例：第十五屆第三次常會表決通過）';
      if (resolution.length > 500) return '會議決議最多 500 字';
      if (body.vote !== undefined && (typeof body.vote !== 'object' || body.vote === null || Array.isArray(body.vote))) return '表決紀錄格式不正確';
      if (type === 'gov.consent') return seatProblem(policy, state.tenures, office, p.email, Math.max(nowMs, p.start ? ms(p.start) : nowMs));
      return null;
    }
    case 'gov.withdraw': {
      const p = pendingOf(state, body.record);
      if (!p) return '找不到等待中的任命或免職';
      if (p.by.email !== email && !personnelRight(policy, roles, [])) return '只有簽這筆的人可以撤回';
      return null;
    }
    case 'gov.resign': {
      const office = officeOf(policy, str(body.office, 200));
      if (!office) return '職位不存在';
      if (office.account) return '機關帳號不能辭職；請管理員修改機關帳號';
      if (!tenureOf(state.tenures, office.id, email, nowMs)) return '你目前沒有擔任這個職位';
      const eff = optDate(body.effective);
      if (eff === null) return '生效日格式不正確';
      if (eff !== undefined && eff < nowMs - 60_000) return '生效日不能早於現在';
      if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 500)) return '理由最多 500 字';
      return null;
    }
    case 'gov.dismiss': {
      const office = officeOf(policy, str(body.office, 200));
      if (!office) return '職位不存在';
      if (office.account) return '機關帳號不能免職；請管理員修改機關帳號';
      const target = lower(body.email);
      if (!tenureOf(state.tenures, office.id, target, nowMs)) return '這個人目前沒有擔任這個職位';
      if (target === email) return '不能免職自己；要離職請用辭職';
      if (!str(body.reason, 500)) return '請寫免職理由';
      if (!str(body.basis, 200)) return '請寫免職的依據（例：評議會裁判字號）';
      if (typeof body.reason === 'string' && body.reason.length > 500) return '理由最多 500 字';
      if (typeof body.basis === 'string' && body.basis.length > 200) return '依據最多 200 字';
      if (!personnelRight(policy, roles, office.dismissBy ?? [])) {
        const by = (office.dismissBy ?? []).map((o) => officeLabel(policy, o)).join('、');
        return by ? `只有${by}或有「管理任免」權限的人可以免職${officeLabel(policy, office.id)}` : `只有有「管理任免」權限的人可以免職${officeLabel(policy, office.id)}`;
      }
      if (state.pending.some((p) => p.type === 'gov.dismiss' && p.office === office.id && p.email === target)) return '這個人已經有一筆等待中的免職';
      return null;
    }
    case 'gov.name.set': {
      const target = lower(body.email);
      if (!state.tenures.some((x) => x.email === target)) return '只有公職人員可以設定顯示名稱';
      if (typeof body.name !== 'string' || body.name.trim().length > 40) return '名稱最多 40 字';
      return canSetName(policy, state, roles, email, target, nowMs) ? null : '只有本人、有「管理任免」權限的人或所屬機關的首長可以改名稱';
    }
    case 'gov.roster.set': {
      const organ = str(body.organ, 40);
      if (!policy.organs.some((o) => o.id === organ)) return '機關不存在';
      if (!rosterOffice(policy, organ)) return '這個機關沒有學生議員之類的「成員」職位，議事名冊帶不進人事';
      // 議事名冊以議事為主（使用者 2026-12-29）：議事那邊確認過能改名冊就算數
      if (body.trusted !== true) {
        const mine = serving(policy, roles);
        const ok = roles.tester || mine.some((o) => o.organ === organ && o.powers.includes('meeting.convene')) || !!personnelRight(policy, roles, []);
        if (!ok) return '只有這個機關有「建立會議」權限的人可以更新議事名冊';
      }
      if (!Array.isArray(body.members) || body.members.length > 500) return '名冊格式不正確';
      const seen = new Set<string>();
      for (const m of body.members as RosterMember[]) {
        const e = lower(m?.email);
        if (!EMAIL.test(e)) return '名冊上每一位都要有學校帳號 email';
        if (seen.has(e)) return `${e} 重複出現在名冊`;
        seen.add(e);
        if (m.name !== undefined && (typeof m.name !== 'string' || m.name.length > 40)) return '姓名最多 40 字';
      }
      return null;
    }
    case 'gov.countersign':
    case 'gov.countersign.reject': {
      const p = pendingOf(state, body.record);
      if (!p || p.stage !== 'countersign') return '找不到等待背書的任免';
      if (!canCountersign(policy, roles, p.organ)) return '只有這個機關的首長可以背書';
      if (type === 'gov.countersign.reject') {
        const reason = str(body.reason, 501);
        if (!reason) return '請寫拒絕的理由';
        if (reason.length > 500) return '理由最多 500 字';
        return null;
      }
      const office = officeOf(policy, p.office)!;
      if (p.type === 'gov.dismiss') return tenureOf(state.tenures, p.office, p.email, nowMs) ? null : '這個人已經沒有擔任這個職位';
      if (office.consentBy?.length) return null;
      return seatProblem(policy, state.tenures, office, p.email, Math.max(nowMs, p.start ? ms(p.start) : nowMs));
    }
  }
}

/** 照順序套用一筆人事紀錄（已經由 checkPersonnelOp 檢查過）；right 是當時算的「憑什麼」 */
export function applyPersonnel(policy: Policy, s: PersonnelState, r: PersonnelRecord, right: { proxy: boolean; endorse: boolean } | null): PersonnelState {
  const t = ms(r.at);
  const by: PersonRef = { actor: r.actor, ...(r.email ? { email: r.email } : {}), ...(r.name ? { name: r.name } : {}) };
  const b = r.body;
  const drop = (n: number) => s.pending.filter((p) => p.n !== n);
  const close = (n: number, outcome: PendingOutcome['outcome'], reason?: string): PersonnelState => ({
    ...s,
    pending: drop(n),
    closed: [...s.closed, { n, outcome, at: r.at, by, ...(reason ? { reason } : {}) }],
  });
  const takeOffice = (p: Pending): PersonnelState => {
    const office = officeOf(policy, p.office)!;
    const from = iso(Math.max(t, p.start ? ms(p.start) : t));
    const tenure: Omit<Tenure, 'office'> = {
      id: String(p.n),
      email: p.email,
      from,
      ...(p.name ? { name: p.name } : {}),
      ...(p.until ? { until: p.until } : {}),
      ...(p.basis ? { basis: p.basis } : {}),
      ...(p.proxy ? { proxy: true } : {}),
    };
    return { ...s, pending: drop(p.n), tenures: seat(s.tenures, office, tenure, p.n) };
  };
  const dismiss = (p: Pending): PersonnelState => ({
    ...s,
    pending: drop(p.n),
    tenures: s.tenures.map((x) => (x.office === p.office && x.email === p.email && holdsAt(x, t) ? { ...x, ended: { at: r.at, reason: `免職：${p.reason}`, n: p.n } } : x)),
  });

  switch (r.type) {
    case 'gov.appoint': {
      const office = officeOf(policy, String(b.office))!;
      const p: Pending = {
        n: r.n,
        type: 'gov.appoint',
        stage: right?.endorse ? 'countersign' : 'consent',
        office: office.id,
        organ: office.organ,
        email: String(b.email),
        ...(typeof b.name === 'string' && b.name.trim() ? { name: b.name.trim() } : {}),
        ...(typeof b.until === 'string' && b.until ? { until: b.until } : {}),
        ...(typeof b.start === 'string' && b.start ? { start: b.start } : {}),
        ...(typeof b.basis === 'string' && b.basis.trim() ? { basis: b.basis.trim() } : {}),
        ...(right?.proxy ? { proxy: true } : {}),
        by,
        at: r.at,
      };
      if (p.stage === 'countersign' || office.consentBy?.length) return { ...s, pending: [...s.pending, p] };
      return takeOffice({ ...p, n: r.n });
    }
    case 'gov.consent':
      return takeOffice(s.pending.find((p) => p.n === b.appointment)!);
    case 'gov.consent.deny':
      return close(b.appointment as number, 'denied', String(b.resolution));
    case 'gov.withdraw':
      return close(b.record as number, 'withdrawn');
    case 'gov.resign': {
      const end = typeof b.effective === 'string' && b.effective ? iso(Math.max(t, ms(b.effective))) : r.at;
      const reason = typeof b.reason === 'string' && b.reason.trim() ? `辭職：${b.reason.trim()}` : '辭職';
      return {
        ...s,
        tenures: s.tenures.map((x) => (x.office === b.office && x.email === r.email && holdsAt(x, t) ? { ...x, ended: { at: end, reason, n: r.n } } : x)),
      };
    }
    case 'gov.dismiss': {
      const office = officeOf(policy, String(b.office))!;
      const p: Pending = {
        n: r.n,
        type: 'gov.dismiss',
        stage: 'countersign',
        office: office.id,
        organ: office.organ,
        email: lower(b.email),
        reason: String(b.reason).trim(),
        basis: String(b.basis).trim(),
        ...(right?.proxy ? { proxy: true } : {}),
        by,
        at: r.at,
      };
      return right?.endorse ? { ...s, pending: [...s.pending, p] } : dismiss(p);
    }
    case 'gov.countersign': {
      const p = s.pending.find((x) => x.n === b.record)!;
      if (p.type === 'gov.dismiss') return dismiss(p);
      const office = officeOf(policy, p.office)!;
      if (office.consentBy?.length) return { ...s, pending: s.pending.map((x) => (x.n === p.n ? { ...x, stage: 'consent' } : x)) };
      return takeOffice(p);
    }
    case 'gov.countersign.reject':
      return close(b.record as number, 'rejected', String(b.reason));
    case 'gov.roster.set': {
      const organ = String(b.organ);
      const office = rosterOffice(policy, organ)!;
      const members = (b.members as RosterMember[]).map((m) => ({ email: lower(m.email), ...(typeof m.name === 'string' && m.name.trim() ? { name: m.name.trim() } : {}) }));
      return { ...s, rosters: { ...s.rosters, [organ]: { office: office.id, members, at: r.at, by } } };
    }
    case 'gov.name.set': {
      const names = { ...s.names };
      const name = String(b.name).trim();
      if (name) names[lower(b.email)] = name;
      else delete names[lower(b.email)];
      return { ...s, names };
    }
  }
}

export const emptyPersonnel = (): PersonnelState => ({ tenures: [], pending: [], closed: [], names: {}, rosters: {} });

/** 這個機關的議事名冊對到哪個職位：標了「成員」的第一個現行職位 */
/** 議員名冊由議事管的機關（議事只開給學生議會，使用者 2026-12-26） */
export const ROSTER_ORGANS = ['council'];

/** 這個職位只由議事名冊帶進來，人事不能任命 */
export const rosterManaged = (policy: Policy, office: string) => ROSTER_ORGANS.some((organ) => rosterOffice(policy, organ)?.id === office);

export const rosterOffice = (policy: Policy, organ: string) => {
  const live = policy.offices.filter((o) => o.organ === organ && !o.abolished && !o.account);
  // 啟用時的職務設定可能還沒有用途標記：退回「<機關>/member」
  return live.find((o) => o.tags?.includes('member')) ?? live.find((o) => o.id === `${organ}/member`);
};

/** 名冊上顯示的名稱：設定過的顯示名稱 → 任命時填的姓名 → Google 帳號的名字 */
export const displayName = (s: PersonnelState, x: { email: string; name?: string }, google?: Record<string, string>) => s.names[x.email] || x.name || google?.[x.email] || undefined;

/** 可以替這個人設定顯示名稱：本人；有「管理任免」的人；他現任職位所屬機關的首長；測試人員 */
export function canSetName(policy: Policy, s: PersonnelState, r: RoleView, email: string, target: string, nowMs: number): boolean {
  const mine = s.tenures.filter((x) => x.email === target);
  // 只在議事名冊上的人，名字由議事名冊管
  if (!mine.length) return false;
  if (target === email) return true;
  if (personnelRight(policy, r, [])) return true;
  const organs = new Set(mine.filter((x) => holdsAt(x, nowMs)).map((x) => officeOf(policy, x.office)?.organ).filter((o): o is string => !!o));
  return [...organs].some((o) => canCountersign(policy, r, o));
}
