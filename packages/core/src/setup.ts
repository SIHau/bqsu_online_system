import { ADMIN_OFFICE, TESTER_OFFICE, activeOffices, officeLabel, officeOf, policyProblems } from './policy';
import type { Policy, Power } from './policy';
import { PERSONNEL_RECORD_LABELS, PERSONNEL_RECORD_TYPES, applyPersonnel, caretakerAt, checkPersonnelOp, emptyPersonnel, holdsAt, personnelRight } from './personnel';
import type { PersonnelRecordType, PersonnelState, Tenure } from './personnel';
import { AMEND_RECORD_LABELS, AMEND_RECORD_TYPES, applyAmend, checkAmendOp, emptyAmend } from './amend';
import type { AmendRecordType, AmendState } from './amend';

/**
 * 治理紀錄（伺服器版）：啟用、首長確認、退回、停用、測試階段、登入設定。
 *
 * 和 studentgov 的帳本不同：紀錄由伺服器依登入的帳號寫入，能不能做只看帳號（checkGovOp）；
 * 裝置簽章另外存在紀錄旁邊當證據（packages/server/src/log.ts），不參與這裡的判斷。
 * 狀態一律由 deriveGov() 從紀錄重算，紀錄只會增加：停用也只是多一筆紀錄（封存），舊的紀錄都還在。
 *
 * 名單上的人用學校 email 指定：首長不用先登入、也不用交身分碼，之後用那個帳號登入就對上。
 * 部署設定指定的人送出名單就直接生效，不用首長確認（使用者 2026-12-28 人事討論）；
 * 舊紀錄裡還在等確認的名單照當時的規則重算。任免（人事模組，personnel.ts）與職務更動（amend.ts）接在同一串紀錄上。
 *
 * 停用：測試階段內測試人員或任一位首長就可以；測試階段結束後，要 Policy.resetBy 列的職位（預設議長與學生會長）
 * 的現任者都在 7 天內同意（使用者 2026-12-28）。
 */

/** 啟用名單送出後，這麼久還沒全部確認就作廢（使用者 2026-12-28） */
export const SETUP_EXPIRE_DAYS = 14;
const DAY = 86_400_000;

export const SETUP_RECORD_TYPES = ['gov.setup.start', 'gov.setup.confirm', 'gov.setup.reject', 'gov.setup.reset', 'gov.testing.set', 'gov.login.adopt'] as const;
export type SetupRecordType = (typeof SETUP_RECORD_TYPES)[number];
export const GOV_RECORD_TYPES = [...SETUP_RECORD_TYPES, ...PERSONNEL_RECORD_TYPES, ...AMEND_RECORD_TYPES] as const;
export type GovRecordType = SetupRecordType | PersonnelRecordType | AmendRecordType;

export const GOV_RECORD_LABELS: Record<GovRecordType, string> = {
  ...PERSONNEL_RECORD_LABELS,
  ...AMEND_RECORD_LABELS,
  'gov.setup.start': '送出啟用名單',
  'gov.setup.confirm': '確認啟用名單',
  'gov.setup.reject': '退回啟用名單',
  'gov.setup.reset': '停用（封存）',
  'gov.testing.set': '調整測試階段',
  'gov.login.adopt': '採用新的登入設定',
};

/** 登入設定：部署設定裡的 Google 用戶端與學校網域。啟用時記下，之後部署設定改了要有人按「採用」 */
export interface LoginConfig {
  clientId: string;
  hostedDomains: string[];
}

/** 啟用名單上的一位：用學校 email 指定 */
export interface SetupHolder {
  office: string;
  /** 小寫 */
  email: string;
  name?: string;
  /** 任期屆滿（ISO）；省略表示沒有寫 */
  until?: string;
}

/** 寫進紀錄的人 */
export interface Who {
  actor: string;
  /** 小寫；沒有 email 的帳號不能做任何治理動作 */
  email?: string;
  name?: string;
}

export interface GovRecord {
  n: number;
  type: GovRecordType;
  actor: string;
  email?: string;
  name?: string;
  /** 伺服器收到的時間 */
  at: string;
  body: Record<string, unknown>;
}

export type SetupOutcome = 'rejected' | 'expired' | 'reset';

/** 一次沒有成功（或被停用）的啟用，封存在歷史裡 */
export interface SetupHistory {
  epoch: number;
  startedAt: string;
  endedAt: string;
  outcome: SetupOutcome;
  /** 退回或停用的人 */
  by?: { actor: string; name?: string };
  reason?: string;
  /** 停用前是不是已經生效 */
  wasActive: boolean;
}

export interface GovState {
  status: 'none' | 'pending' | 'active';
  /** 第幾次啟用（每送出一次名單加一） */
  epoch: number;
  policy?: Policy;
  holders: SetupHolder[];
  initiator?: { actor: string; email?: string; name?: string };
  startedAt?: string;
  /** 還沒確認到這天就作廢 */
  expiresAt?: string;
  activeAt?: string;
  /** 要確認的人（首長；名單上沒有首長時是測試人員） */
  endorsers: SetupHolder[];
  confirmed: Array<{ email: string; at: string }>;
  /** 啟用時（或之後採用時）記下的登入設定 */
  login?: LoginConfig;
  history: SetupHistory[];
  /** 任期、等待中的任免（啟用生效後才有） */
  personnel: PersonnelState;
  /** 職務更動（啟用生效後才有） */
  amend: AmendState;
  /** 測試階段結束後的停用：同意者各自同意，7 天內都同意才停用 */
  resetVotes: ResetVote[];
}

export interface ResetVote {
  office: string;
  email: string;
  name?: string;
  at: string;
  reason?: string;
}

/** 停用的同意要在這麼多天內湊齊 */
export const RESET_VOTE_DAYS = 7;

export const emptyGov = (): GovState => ({
  status: 'none',
  epoch: 0,
  holders: [],
  endorsers: [],
  confirmed: [],
  history: [],
  personnel: emptyPersonnel(),
  amend: emptyAmend(),
  resetVotes: [],
});

export const normEmail = (s: unknown) => (typeof s === 'string' ? s.trim().toLowerCase() : '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 名單上誰要確認：首長；沒有首長時，測試階段的測試人員 */
export function endorsersOf(policy: Policy, holders: SetupHolder[]): SetupHolder[] {
  const heads = holders.filter((h) => officeOf(policy, h.office)?.head);
  if (heads.length) return heads;
  return policy.testing ? holders.filter((h) => officeOf(policy, h.office)?.tester) : [];
}

export const testingActive = (s: GovState, nowMs: number) => !!s.policy?.testing && nowMs < Date.parse(s.policy.testing.until);

export const awaiting = (s: GovState) => s.endorsers.filter((h) => !s.confirmed.some((c) => c.email === h.email));

const sameLogin = (a?: LoginConfig, b?: LoginConfig) =>
  !!a && !!b && a.clientId === b.clientId && [...a.hostedDomains].sort().join(',') === [...b.hostedDomains].sort().join(',');

/** 部署設定的登入和啟用時記下的不同：要有人按「採用新的登入設定」 */
export const loginMismatch = (s: GovState, deploy?: LoginConfig) => s.status === 'active' && !!deploy && !sameLogin(s.login, deploy);

function archive(s: GovState, outcome: SetupOutcome, endedAt: string, by?: SetupHistory['by'], reason?: string): GovState {
  const h: SetupHistory = { epoch: s.epoch, startedAt: s.startedAt!, endedAt, outcome, wasActive: s.status === 'active', ...(by ? { by } : {}), ...(reason ? { reason } : {}) };
  return { ...emptyGov(), epoch: s.epoch, history: [...s.history, h] };
}

/** 等確認超過期限就作廢 */
function expire(s: GovState, nowMs: number): GovState {
  if (s.status === 'pending' && s.expiresAt && nowMs >= Date.parse(s.expiresAt)) return archive(s, 'expired', s.expiresAt);
  return s;
}

/** 啟用生效：名單上的每個人從生效那一刻起任職 */
function activate(s: GovState, at: string): GovState {
  const tenures: Tenure[] = s.holders.map((h, i) => ({
    id: `setup:${s.epoch}#${i}`,
    office: h.office,
    email: h.email,
    from: at,
    ...(h.name ? { name: h.name } : {}),
    ...(h.until ? { until: h.until } : {}),
  }));
  return { ...s, status: 'active', activeAt: at, personnel: { ...emptyPersonnel(), tenures }, amend: emptyAmend(), resetVotes: [] };
}

/** 從紀錄重算狀態（紀錄已經由 checkGovOp 檢查過，這裡只照順序套用） */
export function deriveGov(records: GovRecord[], nowMs: number): GovState {
  let s = emptyGov();
  for (const r of records) {
    s = expire(s, Date.parse(r.at));
    s = applyRecord(s, r);
  }
  return expire(s, nowMs);
}

function applyRecord(s: GovState, r: GovRecord): GovState {
  const by = { actor: r.actor, ...(r.name ? { name: r.name } : {}) };
  if ((PERSONNEL_RECORD_TYPES as readonly string[]).includes(r.type)) {
    const t = Date.parse(r.at);
    const office = typeof r.body.office === 'string' ? officeOf(s.policy!, r.body.office) : undefined;
    // 任命、免職當時「憑什麼」：決定要不要背書、是不是代為登錄
    const right =
      r.type === 'gov.appoint' && office
        ? personnelRight(s.policy!, rolesOf(s, r.email, t), office.appointBy)
        : r.type === 'gov.dismiss' && office
          ? personnelRight(s.policy!, rolesOf(s, r.email, t), office.dismissBy ?? [])
          : null;
    return { ...s, personnel: applyPersonnel(s.policy!, s.personnel, r as never, right) };
  }
  if ((AMEND_RECORD_TYPES as readonly string[]).includes(r.type)) {
    const out = applyAmend(s.policy!, s.amend, s.personnel, r as never, rolesOf(s, r.email, Date.parse(r.at)));
    return { ...s, ...out };
  }
  switch (r.type as SetupRecordType) {
    case 'gov.setup.start': {
      const policy = r.body.policy as Policy;
      const holders = r.body.holders as SetupHolder[];
      const endorsers = endorsersOf(policy, holders);
      const confirmed = r.email && endorsers.some((h) => h.email === r.email) ? [{ email: r.email, at: r.at }] : [];
      const next: GovState = {
        ...emptyGov(),
        status: 'pending',
        epoch: s.epoch + 1,
        policy,
        holders,
        initiator: { actor: r.actor, ...(r.email ? { email: r.email } : {}), ...(r.name ? { name: r.name } : {}) },
        startedAt: r.at,
        expiresAt: new Date(Date.parse(r.at) + SETUP_EXPIRE_DAYS * DAY).toISOString(),
        endorsers,
        confirmed,
        ...(r.body.login ? { login: r.body.login as LoginConfig } : {}),
        history: s.history,
      };
      // 新的紀錄（direct）送出就生效；2026-12-28 以前的紀錄照當時規則，要等首長確認
      if (r.body.direct) return activate({ ...next, endorsers: [], confirmed: [] }, r.at);
      return awaiting(next).length ? next : activate(next, r.at);
    }
    case 'gov.setup.confirm': {
      const next = { ...s, confirmed: [...s.confirmed, { email: r.email!, at: r.at }] };
      return awaiting(next).length ? next : activate(next, r.at);
    }
    case 'gov.setup.reject':
      return archive(s, 'rejected', r.at, by, String(r.body.reason ?? ''));
    case 'gov.setup.reset': {
      const reason = typeof r.body.reason === 'string' && r.body.reason.trim() ? r.body.reason.trim() : undefined;
      const t = Date.parse(r.at);
      if (s.status !== 'active' || testingActive(s, t)) return archive(s, 'reset', r.at, by, reason);
      // 測試階段結束後：記下同意，湊齊才停用
      const mine = resetOfficesOf(s, rolesOf(s, r.email, t));
      const votes = [
        ...liveVotes(s, t).filter((v) => !(v.email === r.email && mine.includes(v.office))),
        ...mine.map((office) => ({ office, email: r.email!, ...(r.name ? { name: r.name } : {}), at: r.at, ...(reason ? { reason } : {}) })),
      ];
      const need = s.policy!.resetBy ?? [];
      if (need.length && need.every((o) => votes.some((v) => v.office === o))) return archive(s, 'reset', r.at, by, reason);
      return { ...s, resetVotes: votes };
    }
    case 'gov.testing.set':
      return { ...s, policy: { ...s.policy!, testing: { until: String(r.body.until) } } };
    case 'gov.login.adopt':
      return { ...s, login: r.body.login as LoginConfig };
  }
  return s;
}

// ---------- 職位與權限 ----------

export interface Holding {
  office: string;
  /** 含機關名的完整名稱 */
  label: string;
  organ: string;
  until?: string;
  /** 任期屆滿、還沒有人接任：只剩看守權限 */
  caretaker: boolean;
  /** 現在能用的權限（看守時是看守權限） */
  powers: Power[];
}

export interface Roles {
  /** 已啟用（所有要確認的人都確認了） */
  active: boolean;
  offices: Holding[];
  /** 測試階段內的測試人員：所有權限 */
  tester: boolean;
  /** 管理員：所有權限 */
  admin: boolean;
}

export const NO_ROLES: Roles = { active: false, offices: [], tester: false, admin: false };

/**
 * 這個帳號現在擔任的職位：任期（啟用名單與之後的任免）裡用這個 email、現在在任的，加上機關帳號（沒有任期）。
 * 任期屆滿、還沒有人接任時是看守，只剩看守權限；測試人員過了測試階段就不算。
 * 這是整個網站唯一算「誰有什麼權限」的地方：伺服器的每個 API 都用 rolesOf + hasPower，網頁向 /api/gov/me 要結果。
 */
export function rolesOf(s: GovState, email: string | undefined, nowMs: number): Roles {
  if (s.status !== 'active' || !s.policy || !email) return { ...NO_ROLES, active: s.status === 'active' };
  const p = s.policy;
  const e = normEmail(email);
  const held = new Map<string, Tenure | null>();
  for (const x of s.personnel.tenures) if (x.email === e && holdsAt(x, nowMs)) held.set(x.office, x);
  for (const o of activeOffices(p)) if (o.account && o.account === e) held.set(o.id, null);
  // 議事名冊上的人：擔任那個機關標了「成員」的職位，沒有任期（已經有任期的照任期算）
  for (const r of Object.values(s.personnel.rosters ?? {})) if (!held.has(r.office) && r.members.some((m) => m.email === e)) held.set(r.office, null);
  const offices: Holding[] = [];
  let tester = false;
  let admin = false;
  for (const [id, x] of held) {
    const o = officeOf(p, id);
    if (!o || o.abolished) continue;
    if (o.tester && !testingActive(s, nowMs)) continue;
    const caretaker = !!x && caretakerAt(x, nowMs);
    if (o.tester && !caretaker) tester = true;
    if (id === ADMIN_OFFICE && !caretaker) admin = true;
    const powers = caretaker ? [...(o.caretakerPowers ?? [])] : [...o.powers];
    offices.push({ office: id, label: officeLabel(p, id), organ: o.organ, ...(x?.until ? { until: x.until } : {}), caretaker, powers });
  }
  return { active: true, offices, tester, admin };
}

/** 有沒有某項權限；organ 限定以哪個機關的名義。測試人員、管理員有所有權限；看守時只算看守權限 */
export const hasPower = (r: Roles, power: Power, organ?: string) => r.tester || r.admin || r.offices.some((o) => (!organ || o.organ === organ) && o.powers.includes(power));

/** 我現任（不是看守）的停用同意者職位 */
const resetOfficesOf = (s: GovState, r: Roles) => r.offices.filter((o) => !o.caretaker && (s.policy?.resetBy ?? []).includes(o.office)).map((o) => o.office);

/** 還沒過期的停用同意 */
export const liveVotes = (s: GovState, nowMs: number) => s.resetVotes.filter((v) => Date.parse(v.at) > nowMs - RESET_VOTE_DAYS * DAY);

/** 現任（不是看守的）機關首長 */
const isHead = (s: GovState, r: Roles) => r.offices.some((o) => !o.caretaker && !!officeOf(s.policy!, o.office)?.head);

// ---------- 檢查一個動作 ----------

export interface GovContext {
  /** 部署設定指定、可以發起啟用的帳號 email（小寫） */
  initiators: string[];
  /** 部署設定的登入設定 */
  login?: LoginConfig;
  nowMs: number;
}

/** 能不能做這個動作；可以就回 null。body 是裝置簽下的內容 */
export function checkGovOp(s: GovState, type: GovRecordType, body: Record<string, unknown>, who: Who, ctx: GovContext): string | null {
  const email = normEmail(who.email);
  if (!email) return '這個帳號沒有 email，不能做治理動作';
  const roles = rolesOf(s, email, ctx.nowMs);
  if ((PERSONNEL_RECORD_TYPES as readonly string[]).includes(type)) {
    if (s.status !== 'active' || !s.policy) return '網站還沒有啟用';
    return checkPersonnelOp(type as PersonnelRecordType, body, { policy: s.policy, state: s.personnel, roles, email, nowMs: ctx.nowMs });
  }
  if ((AMEND_RECORD_TYPES as readonly string[]).includes(type)) {
    if (s.status !== 'active' || !s.policy) return '網站還沒有啟用';
    return checkAmendOp(type as AmendRecordType, body, { policy: s.policy, amend: s.amend, roles, email, nowMs: ctx.nowMs });
  }
  switch (type as SetupRecordType) {
    case 'gov.setup.start': {
      if (!ctx.initiators.includes(email)) return '只有系統設定指定的帳號可以發起啟用';
      if (s.status === 'pending') return '已經有一份等待確認的啟用名單';
      if (s.status === 'active') return '網站已經啟用；要重來請先停用';
      return setupProblem(body, ctx.nowMs);
    }
    case 'gov.setup.confirm': {
      if (s.status !== 'pending') return '啟用名單送出就生效，不需要確認';
      if (body.epoch !== s.epoch) return '這份啟用名單已經換過，請重新整理';
      if (!s.endorsers.some((h) => h.email === email)) return '你不在這份名單要確認的人裡面';
      if (s.confirmed.some((c) => c.email === email)) return '你已經確認過了';
      return null;
    }
    case 'gov.setup.reject': {
      if (s.status !== 'pending') return '啟用名單送出就生效，不能退回；要重來請停用';
      if (body.epoch !== s.epoch) return '這份啟用名單已經換過，請重新整理';
      if (!s.endorsers.some((h) => h.email === email)) return '只有名單上要確認的人可以退回';
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (!reason) return '請寫退回的理由';
      if (reason.length > 500) return '理由最多 500 字';
      return null;
    }
    case 'gov.setup.reset': {
      if (s.status === 'none') return '網站還沒有啟用';
      if (body.epoch !== s.epoch) return '這份啟用名單已經換過，請重新整理';
      if (s.status === 'pending') return s.initiator?.email === email ? null : '帳本還沒生效時，只有發起的人可以停用';
      if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 500)) return '理由最多 500 字';
      if (testingActive(s, ctx.nowMs)) return roles.tester || isHead(s, roles) ? null : '只有測試人員或機關首長可以停用';
      const need = s.policy?.resetBy ?? [];
      if (!need.length) return '測試階段已經結束，職務設定沒有指定誰可以停用';
      const mine = resetOfficesOf(s, roles);
      const names = need.map((o) => officeLabel(s.policy!, o)).join('、');
      if (!mine.length) return `測試階段結束後，停用要${names}都同意`;
      if (mine.every((o) => liveVotes(s, ctx.nowMs).some((v) => v.office === o && v.email === email))) return '你已經同意停用了，等其他人同意';
      return null;
    }
    case 'gov.testing.set': {
      if (s.status !== 'active') return '網站還沒有啟用';
      if (!s.policy?.testing) return '這次啟用沒有設定測試階段';
      if (!testingActive(s, ctx.nowMs)) return '測試階段已經結束，不能再調整';
      if (!(roles.tester || roles.admin || isHead(s, roles))) return '只有測試人員、管理員或機關首長可以調整測試階段';
      const until = typeof body.until === 'string' ? Date.parse(body.until) : NaN;
      if (!Number.isFinite(until)) return '結束時間格式不正確';
      if (until < ctx.nowMs) return '結束時間不能早於現在';
      return null;
    }
    case 'gov.login.adopt': {
      if (s.status !== 'active') return '網站還沒有啟用';
      if (!ctx.login) return '部署設定沒有登入設定';
      if (!loginMismatch(s, ctx.login)) return '登入設定沒有變更';
      return roles.tester || roles.admin || isHead(s, roles) ? null : '只有測試人員、管理員或機關首長可以採用新的登入設定';
    }
  }
  return '不認得的動作';
}

/** 檢查啟用名單 */
export function setupProblem(body: Record<string, unknown>, nowMs: number): string | null {
  const policy = body.policy as Policy | undefined;
  if (!policy || typeof policy !== 'object') return '缺少機關與職位設定';
  const problems = policyProblems(policy);
  if (problems.length) return `機關與職位設定有問題：${problems[0]}`;
  if (policy.testing && !(Date.parse(policy.testing.until) > nowMs)) return '測試階段的結束日要在今天之後';
  if (!Array.isArray(body.holders)) return '缺少啟用名單';
  const holders = body.holders as SetupHolder[];
  if (holders.length > 200) return '名單太長';
  const seen = new Set<string>();
  const count = new Map<string, number>();
  for (const h of holders) {
    const o = h && typeof h.office === 'string' ? officeOf(policy, h.office) : undefined;
    if (!o || o.abolished) return '名單上有不存在的職位';
    const label = officeLabel(policy, o.id);
    if (typeof h.email !== 'string' || h.email !== normEmail(h.email) || !EMAIL.test(h.email)) return `${label}：學校 email 格式不正確`;
    if (o.account) return `${label}是機關帳號的職位，用機關帳號登入就自動擔任，不用列在名單上`;
    if (h.name !== undefined && (typeof h.name !== 'string' || h.name.length > 40)) return `${label}：姓名格式不正確`;
    if (h.until !== undefined && !(typeof h.until === 'string' && Date.parse(h.until) > nowMs)) return `${label}：任期屆滿日要在今天之後`;
    if (o.termRequired && !h.until) return `${label}要寫任期屆滿日`;
    if (o.tester && !policy.testing) return '沒有設定測試階段時不能列測試人員';
    const key = `${h.office} ${h.email}`;
    if (seen.has(key)) return `${label}：同一個人重複列了兩次`;
    seen.add(key);
    count.set(o.id, (count.get(o.id) ?? 0) + 1);
    if (o.seats && count.get(o.id)! > o.seats) return `${label}只有 ${o.seats} 席`;
    if (o.head && count.get(o.id)! > 1) return `${label}只能有一位`;
  }
  if (!endorsersOf(policy, holders).length) return '名單上至少要有一位機關首長（或測試階段的測試人員），之後的任免才有人能背書';
  if (holders.some((h) => h.office === TESTER_OFFICE) && !policy.testing) return '沒有設定測試階段時不能列測試人員';
  return null;
}
