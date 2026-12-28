import { ADMIN_OFFICE, TESTER_OFFICE, activeOffices, officeLabel, officeOf, policyProblems } from './policy';
import type { Policy, Power } from './policy';

/**
 * 治理紀錄（伺服器版）：啟用、首長確認、退回、停用、測試階段、登入設定。
 *
 * 和 studentgov 的帳本不同：紀錄由伺服器依登入的帳號寫入，能不能做只看帳號（checkGovOp）；
 * 裝置簽章另外存在紀錄旁邊當證據（packages/server/src/log.ts），不參與這裡的判斷。
 * 狀態一律由 deriveGov() 從紀錄重算，紀錄只會增加：停用也只是多一筆紀錄（封存），舊的紀錄都還在。
 *
 * 名單上的人用學校 email 指定：首長不用先登入、也不用交身分碼，之後用那個帳號登入就對上。
 * 之後的任免（人事模組）會在同一串紀錄上加新的種類。
 */

/** 啟用名單送出後，這麼久還沒全部確認就作廢（使用者 2026-12-28） */
export const SETUP_EXPIRE_DAYS = 14;
const DAY = 86_400_000;

export const GOV_RECORD_TYPES = ['gov.setup.start', 'gov.setup.confirm', 'gov.setup.reject', 'gov.setup.reset', 'gov.testing.set', 'gov.login.adopt'] as const;
export type GovRecordType = (typeof GOV_RECORD_TYPES)[number];

export const GOV_RECORD_LABELS: Record<GovRecordType, string> = {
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
}

export const emptyGov = (): GovState => ({ status: 'none', epoch: 0, holders: [], endorsers: [], confirmed: [], history: [] });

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
  switch (r.type) {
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
      return awaiting(next).length ? next : { ...next, status: 'active', activeAt: r.at };
    }
    case 'gov.setup.confirm': {
      const next = { ...s, confirmed: [...s.confirmed, { email: r.email!, at: r.at }] };
      return awaiting(next).length ? next : { ...next, status: 'active', activeAt: r.at };
    }
    case 'gov.setup.reject':
      return archive(s, 'rejected', r.at, by, String(r.body.reason ?? ''));
    case 'gov.setup.reset':
      return archive(s, 'reset', r.at, by, typeof r.body.reason === 'string' ? r.body.reason : undefined);
    case 'gov.testing.set':
      return { ...s, policy: { ...s.policy!, testing: { until: String(r.body.until) } } };
    case 'gov.login.adopt':
      return { ...s, login: r.body.login as LoginConfig };
  }
}

// ---------- 職位與權限 ----------

export interface Holding {
  office: string;
  /** 含機關名的完整名稱 */
  label: string;
  organ: string;
  until?: string;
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
 * 這個帳號現在擔任的職位：啟用名單上用這個 email 指定、任期還沒滿的，加上機關帳號。
 * 測試人員過了測試階段就不算。
 */
export function rolesOf(s: GovState, email: string | undefined, nowMs: number): Roles {
  if (s.status !== 'active' || !s.policy || !email) return { ...NO_ROLES, active: s.status === 'active' };
  const p = s.policy;
  const e = normEmail(email);
  const ids = new Set<string>();
  for (const h of s.holders) if (h.email === e && (!h.until || nowMs < Date.parse(h.until))) ids.add(h.office);
  for (const o of activeOffices(p)) if (o.account && o.account === e) ids.add(o.id);
  const offices: Holding[] = [];
  let tester = false;
  for (const id of ids) {
    const o = officeOf(p, id);
    if (!o || o.abolished) continue;
    if (o.tester) {
      if (!testingActive(s, nowMs)) continue;
      tester = true;
    }
    const until = s.holders.find((h) => h.office === id && h.email === e)?.until;
    offices.push({ office: id, label: officeLabel(p, id), organ: o.organ, ...(until ? { until } : {}), powers: [...o.powers] });
  }
  return { active: true, offices, tester, admin: ids.has(ADMIN_OFFICE) };
}

/** 有沒有某項權限；organ 限定以哪個機關的名義。測試人員、管理員有所有權限 */
export const hasPower = (r: Roles, power: Power, organ?: string) => r.tester || r.admin || r.offices.some((o) => (!organ || o.organ === organ) && o.powers.includes(power));

const isHead = (s: GovState, r: Roles) => r.offices.some((o) => !!officeOf(s.policy!, o.office)?.head);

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
  switch (type) {
    case 'gov.setup.start': {
      if (!ctx.initiators.includes(email)) return '只有系統設定指定的帳號可以發起啟用';
      if (s.status === 'pending') return '已經有一份等待確認的啟用名單';
      if (s.status === 'active') return '網站已經啟用；要重來請先停用';
      return setupProblem(body, ctx.nowMs);
    }
    case 'gov.setup.confirm': {
      if (s.status !== 'pending') return '目前沒有等待確認的啟用名單';
      if (body.epoch !== s.epoch) return '這份啟用名單已經換過，請重新整理';
      if (!s.endorsers.some((h) => h.email === email)) return '你不在這份名單要確認的人裡面';
      if (s.confirmed.some((c) => c.email === email)) return '你已經確認過了';
      return null;
    }
    case 'gov.setup.reject': {
      if (s.status !== 'pending') return '目前沒有等待確認的啟用名單';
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
      if (!testingActive(s, ctx.nowMs)) return '測試階段已經結束，不能停用';
      return roles.tester || isHead(s, roles) ? null : '只有測試人員或機關首長可以停用';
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
  if (!endorsersOf(policy, holders).length) return '名單上至少要有一位機關首長（或測試階段的測試人員）來確認';
  if (holders.some((h) => h.office === TESTER_OFFICE) && !policy.testing) return '沒有設定測試階段時不能列測試人員';
  return null;
}
