import { GOV_RECORD_TYPES, activeOffices, amendRight, appointedMembers, amendSignable, canSetName, displayName, liveVotes, awaiting, canCountersign, checkGovOp, deriveGov, hasPower, holdsAt, loginMismatch, normEmail, officeOf, personnelRight, rolesOf, testingActive, withAdmin } from '@bqsu/core';
import type { AmendPending, GovRecord, GovRecordType, GovState, LoginConfig, Pending, Policy, Roles, SetupHolder, SignedAction, Tenure } from '@bqsu/core';
import type { Store } from './auth';
import type { Me } from './council';
import { json } from './http';
import { checkAction, logEntry } from './log';
import type { LogEntry } from './log';

/**
 * 治理紀錄 API（/api/gov/*）：啟用、停用、測試階段、登入設定，人事的任命、同意、辭職、免職、背書，以及職務更動。
 * 能不能做只看登入的帳號（checkGovOp）；每筆另附裝置簽章，連同帳號、裝置、時間存在紀錄旁邊當證據。
 * 紀錄只增不減：停用也是一筆紀錄，舊的都還在（封存）。
 */

export interface GovDeps {
  store: Store;
  whoami(req: Request): Promise<Me | null>;
  /** 部署設定指定、可以發起啟用的帳號 email */
  initiators: string[];
  /** 部署設定的登入設定 */
  login?: LoginConfig;
  /** 新網站啟用時用的機關與職位範本 */
  template: Policy;
  now(): number;
}

const K = {
  count: 'gov:n',
  record: (n: number) => `gov:rec:${String(n).padStart(6, '0')}`,
  entry: (n: number) => `gov:entry:${String(n).padStart(6, '0')}`,
  /** 公職人員登入時記下的 Google 帳號名字（email → 名字）：名冊沒有填姓名時顯示這個 */
  googleNames: 'gov:google-names',
};

export async function readRecords(store: Store): Promise<GovRecord[]> {
  const count = (await store.get<number>(K.count)) ?? 0;
  const out: GovRecord[] = [];
  for (let n = 1; n <= count; n++) {
    const r = await store.get<GovRecord>(K.record(n));
    if (r) out.push(r);
  }
  return out;
}

/** 現在的狀態（給同一個 Worker 的其他模組問職位用） */
export const govState = async (store: Store, nowMs: number) => deriveGov(await readRecords(store), nowMs);

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json();
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 沒登入的人看不到名單上的 email */
const holderView = (h: SetupHolder, withEmail: boolean) => ({ office: h.office, ...(h.name ? { name: h.name } : {}), ...(h.until ? { until: h.until } : {}), ...(withEmail ? { email: h.email } : {}) });

const tenureView = (x: Tenure, name: string | undefined, withEmail: boolean) => {
  const { email, name: _n, ...rest } = x;
  return { ...rest, ...(name ? { name } : {}), ...(withEmail ? { email } : {}) };
};
const pendingView = (p: Pending, name: string | undefined, withEmail: boolean) => {
  const { email, by, name: _n, ...rest } = p;
  return { ...rest, ...(name ? { name } : {}), by: { name: by.name, ...(withEmail && by.email ? { email: by.email } : {}) }, ...(withEmail ? { email } : {}) };
};

const who = (p: { name?: string; email?: string }, withEmail: boolean) => ({ name: p.name, ...(withEmail && p.email ? { email: p.email } : {}) });
const amendView = (p: AmendPending, withEmail: boolean) => ({ ...p, by: who(p.by, withEmail), signed: p.signed.map((x) => ({ ...x, by: who(x.by, withEmail) })) });

/**
 * 公開的治理狀態。沒登入（withEmail = false）時只看得到設定成「名冊公開」的職位的現任者，
 * 看不到 email、等待中的任免與職務更動（使用者 2026-12-28）。google 是公職人員登入時記下的 Google 名字。
 */
export function publicGov(s: GovState, withEmail: boolean, nowMs: number, google: Record<string, string> = {}) {
  const visible = (office: string) => withEmail || !!(s.policy && officeOf(s.policy, office)?.public);
  const nameOf = (x: { email: string; name?: string }) => displayName(s.personnel, x, google);
  return {
    status: s.status,
    epoch: s.epoch,
    ...(s.policy ? { policy: s.policy } : {}),
    holders: s.holders.filter((h) => visible(h.office)).map((h) => holderView(h, withEmail)),
    endorsers: s.endorsers.filter((h) => visible(h.office)).map((h) => holderView(h, withEmail)),
    awaiting: awaiting(s).filter((h) => visible(h.office)).map((h) => holderView(h, withEmail)),
    confirmed: s.confirmed.flatMap((c) => {
      const h = s.endorsers.find((x) => x.email === c.email)!;
      return visible(h.office) ? [{ at: c.at, ...holderView(h, withEmail) }] : [];
    }),
    ...(s.initiator ? { initiator: { name: s.initiator.name, ...(withEmail && s.initiator.email ? { email: s.initiator.email } : {}) } } : {}),
    ...(s.startedAt ? { startedAt: s.startedAt } : {}),
    ...(s.expiresAt ? { expiresAt: s.expiresAt } : {}),
    ...(s.activeAt ? { activeAt: s.activeAt } : {}),
    testing: s.policy?.testing ? { until: s.policy.testing.until, active: testingActive(s, nowMs) } : null,
    ...(s.login ? { login: s.login } : {}),
    history: s.history.map((h) => ({ ...h, by: h.by ? { name: h.by.name } : undefined })),
    personnel: {
      /** 現任（含看守、還沒就職的）在前，卸任的在後 */
      tenures: s.personnel.tenures
        .filter((x) => withEmail || (visible(x.office) && (holdsAt(x, nowMs) || Date.parse(x.from) > nowMs)))
        .map((x) => ({ ...tenureView(x, nameOf(x), withEmail), current: holdsAt(x, nowMs) || Date.parse(x.from) > nowMs })),
      pending: withEmail ? s.personnel.pending.map((p) => pendingView(p, nameOf(p), withEmail)) : [],
      closed: withEmail ? s.personnel.closed.map((c) => ({ ...c, by: { name: c.by.name } })) : [],
      /** 議事名冊帶進來的人（擔任該機關標了「成員」的職位，沒有任期） */
      rosters: Object.fromEntries(
        Object.entries(s.personnel.rosters)
          .filter(([, r]) => visible(r.office))
          .map(([organ, r]) => [organ, { office: r.office, at: r.at, members: r.members.map((m) => ({ ...(m.name || google[m.email] ? { name: m.name || google[m.email] } : {}), ...(withEmail ? { email: m.email } : {}) })) }]),
      ),
    },
    amend: withEmail
      ? {
          pending: s.amend.pending && amendView(s.amend.pending, withEmail),
          done: s.amend.done.map((d) => ({ ...d, by: who(d.by, withEmail) })),
          closed: s.amend.closed.map((c) => ({ ...c, by: who(c.by, withEmail) })),
        }
      : { pending: null, done: [], closed: [] },
    /** 測試階段結束後的停用：已經同意的人（7 天內） */
    resetVotes: liveVotes(s, nowMs).map((v) => ({ office: v.office, at: v.at, ...(v.name ? { name: v.name } : {}), ...(v.reason ? { reason: v.reason } : {}) })),
  };
}

/** 畫面用：我現在能做哪些任免（伺服器收到時會再用 checkGovOp 檢查一次） */
function myPersonnel(s: GovState, roles: Roles, email: string, nowMs: number) {
  if (s.status !== 'active' || !s.policy) return null;
  const p = s.policy;
  const offices = activeOffices(p).filter((o) => !o.account);
  const rightFor = (by: string[]) => personnelRight(p, roles, by);
  const ability = (by: string[]) => {
    const r = rightFor(by);
    return r ? { proxy: r.proxy, endorse: r.endorse } : null;
  };
  return {
    appoint: offices.flatMap((o) => {
      const r = ability(o.appointBy);
      return r ? [{ office: o.id, ...r }] : [];
    }),
    dismiss: offices.flatMap((o) => {
      const r = ability(o.dismissBy ?? []);
      return r ? [{ office: o.id, ...r }] : [];
    }),
    consent: s.personnel.pending.filter((x) => x.stage === 'consent' && !!rightFor(officeOf(p, x.office)?.consentBy ?? [])).map((x) => x.n),
    countersign: s.personnel.pending.filter((x) => x.stage === 'countersign' && canCountersign(p, roles, x.organ)).map((x) => x.n),
    withdraw: s.personnel.pending.filter((x) => x.by.email === email || !!rightFor([])).map((x) => x.n),
    resign: s.personnel.tenures.filter((x) => x.email === email && holdsAt(x, nowMs)).map((x) => x.office),
    /** 我可以改顯示名稱的人（email） */
    rename: [...new Set(s.personnel.tenures.map((x) => x.email))].filter((e) => canSetName(p, s.personnel, roles, email, e, nowMs)),
  };
}

/** 畫面用：我能不能做職務更動、要不要背書，能不能背書或撤回等待中的那筆 */
function myAmend(s: GovState, roles: Roles, email: string) {
  if (s.status !== 'active' || !s.policy) return null;
  const right = amendRight(s.policy, roles);
  const p = s.amend.pending;
  return {
    edit: right ? { endorse: right.endorse } : null,
    countersign: !!p && amendSignable(s.policy, p, roles).length > 0,
    withdraw: !!p && (p.by.email === email || !!right),
  };
}

/** 我在治理紀錄裡的身分，以及畫面上每個按鈕能不能按（伺服器收到時會再檢查一次） */
export function myGov(s: GovState, me: Me, deps: Pick<GovDeps, 'initiators' | 'login'>, nowMs: number) {
  const who = { actor: me.account.actor, email: me.account.email, name: me.account.name };
  const ctx = { initiators: deps.initiators, login: deps.login, nowMs };
  const ok = (type: GovRecordType, body: Record<string, unknown>) => checkGovOp(s, type, body, who, ctx) === null;
  const email = normEmail(me.account.email);
  const roles = rolesOf(s, email, nowMs);
  return {
    roles,
    /** 部署設定指定、可以發起啟用的帳號（網站還沒啟用時也能改網站設定、看登入名單） */
    setupAdmin: deps.initiators.includes(email),
    /** 名單上要我確認、我還沒確認 */
    toConfirm: s.status === 'pending' && awaiting(s).some((h) => h.email === email),
    can: {
      // 發起時名單還沒填：只看身分與狀態
      start: deps.initiators.includes(email) && s.status === 'none',
      confirm: ok('gov.setup.confirm', { epoch: s.epoch }),
      reject: s.status === 'pending' && s.endorsers.some((h) => h.email === email),
      reset: s.status !== 'none' && ok('gov.setup.reset', { epoch: s.epoch }),
      testing: s.status === 'active' && ok('gov.testing.set', { until: s.policy?.testing?.until ?? '' }),
      adoptLogin: ok('gov.login.adopt', {}),
    },
    loginMismatch: loginMismatch(s, deps.login),
    personnel: myPersonnel(s, roles, email, nowMs),
    amend: myAmend(s, roles, email),
  };
}

/** 看得到完整紀錄（含裝置）：管理員、測試人員、機關首長 */
const canSeeLog = (s: GovState, roles: Roles) => roles.admin || roles.tester || roles.offices.some((o) => !o.caretaker && !!(s.policy && officeOf(s.policy, o.office)?.head));

export async function handleGov(req: Request, path: string, deps: GovDeps): Promise<Response | null> {
  if (path !== '/api/gov' && !path.startsWith('/api/gov/')) return null;
  const { store } = deps;
  const nowMs = deps.now();
  const records = await readRecords(store);
  const s = deriveGov(records, nowMs);

  // 公開：誰在名單上（沒登入看不到 email）、狀態、歷史
  const google = (await store.get<Record<string, string>>(K.googleNames)) ?? {};
  if (path === '/api/gov' && req.method === 'GET') {
    const me = await deps.whoami(req);
    return json({ gov: publicGov(s, !!me, nowMs, google) });
  }

  // 新網站啟用用的範本：板中的機關與職位，加上中央管理的管理員
  if (path === '/api/gov/template' && req.method === 'GET') return json({ policy: withAdmin(deps.template) });

  const me = await deps.whoami(req);
  if (!me) return json({ error: '尚未登入' }, 401);

  if (path === '/api/gov/me' && req.method === 'GET') {
    // 公職人員登入時記下 Google 名字，名冊沒填姓名時顯示（使用者 2026-12-28）
    const email = normEmail(me.account.email);
    const gname = me.account.name?.trim();
    if (gname && s.personnel.tenures.some((x) => x.email === email) && google[email] !== gname) await store.put(K.googleNames, { ...google, [email]: gname });
    return json(myGov(s, me, deps, nowMs));
  }

  if (path === '/api/gov/log' && req.method === 'GET') {
    if (!canSeeLog(s, rolesOf(s, me.account.email, nowMs))) return json({ error: '只有管理員、測試人員或機關首長可以看完整紀錄' }, 403);
    const log: Array<GovRecord & { entry?: LogEntry }> = [];
    for (const r of records) {
      const entry = await store.get<LogEntry>(K.entry(r.n));
      log.push(entry ? { ...r, entry } : r);
    }
    return json({ log });
  }

  // POST /api/gov/act { action }：一個治理動作，種類寫在裝置簽章裡
  if (path === '/api/gov/act' && req.method === 'POST') {
    const b = await readBody(req);
    const type = (b?.action as Partial<SignedAction> | undefined)?.type as GovRecordType;
    if (!GOV_RECORD_TYPES.includes(type)) return json({ error: '不認得的動作' }, 400);
    const a = checkAction(me, b?.action, type, nowMs);
    if (!a.ok) return json({ error: a.problem }, 400);
    const body = (a.action.body && typeof a.action.body === 'object' ? a.action.body : {}) as Record<string, unknown>;
    const who = { actor: me.account.actor, email: me.account.email, name: me.account.name };
    const problem = checkGovOp(s, type, body, who, { initiators: deps.initiators, login: deps.login, nowMs });
    if (problem) return json({ error: problem }, 403);
    // 記下的內容：登入設定一律用伺服器的部署設定，不採用網頁送來的
    const recorded: Record<string, unknown> =
      type === 'gov.setup.start'
        ? // direct：送出就生效，不用首長確認（使用者 2026-12-28）
          { policy: body.policy, holders: body.holders, ...(deps.login ? { login: deps.login } : {}), direct: true }
        : type === 'gov.login.adopt'
          ? { login: deps.login }
          : body;
    const n = records.length + 1;
    const record: GovRecord = {
      n,
      type,
      actor: me.account.actor,
      ...(me.account.email ? { email: normEmail(me.account.email) } : {}),
      ...(me.account.name ? { name: me.account.name } : {}),
      at: new Date(nowMs).toISOString(),
      body: recorded,
    };
    await store.put(K.record(n), record);
    await store.put(K.entry(n), logEntry(me, a.action, nowMs));
    await store.put(K.count, n);
    const next = deriveGov([...records, record], nowMs);
    return json({ gov: publicGov(next, true, nowMs, google), me: myGov(next, me, deps, nowMs) });
  }

  return json({ error: '找不到' }, 404);
}

/**
 * 議事名冊改了：由改名冊的人記一筆 gov.roster.set（同一個 Worker 的議事模組呼叫，不經過公開網址）。
 * 網站還沒啟用時不用記；回傳問題或 null。entry 是議事那筆修改的裝置簽章紀錄。
 */
export async function recordRoster(store: Store, me: Me, body: { organ: string; members: Array<{ email: string; name?: string }> }, entry: LogEntry | undefined, deps: Pick<GovDeps, 'initiators' | 'login'>, nowMs: number): Promise<string | null> {
  const records = await readRecords(store);
  const s = deriveGov(records, nowMs);
  if (s.status !== 'active') return null;
  const prev = s.personnel.rosters[body.organ];
  if (prev && JSON.stringify(prev.members) === JSON.stringify(body.members.map((m) => ({ email: normEmail(m.email), ...(m.name?.trim() ? { name: m.name.trim() } : {}) })))) return null;
  const who = { actor: me.account.actor, email: me.account.email, name: me.account.name };
  const problem = checkGovOp(s, 'gov.roster.set', body, who, { initiators: deps.initiators, login: deps.login, nowMs });
  if (problem) return problem;
  const n = records.length + 1;
  const record: GovRecord = {
    n,
    type: 'gov.roster.set',
    actor: me.account.actor,
    ...(me.account.email ? { email: normEmail(me.account.email) } : {}),
    ...(me.account.name ? { name: me.account.name } : {}),
    at: new Date(nowMs).toISOString(),
    body,
  };
  await store.put(K.record(n), record);
  if (entry) await store.put(K.entry(n), entry);
  await store.put(K.count, n);
  return null;
}

/** 給議事模組：人事任命的議員（網站還沒啟用時 null） */
export async function appointedFor(store: Store, organ: string, nowMs: number): Promise<Array<{ email: string; name?: string }> | null> {
  const s = await govState(store, nowMs);
  if (s.status !== 'active' || !s.policy) return null;
  const google = (await store.get<Record<string, string>>(K.googleNames)) ?? {};
  return appointedMembers(s.policy, s.personnel, organ, nowMs).map((m) => (m.name || !google[m.email] ? m : { ...m, name: google[m.email] }));
}

/** 給同一個 Worker 的其他模組：某個帳號的職位 */
export async function rolesFor(store: Store, email: string | undefined, nowMs: number): Promise<Roles> {
  return rolesOf(await govState(store, nowMs), email, nowMs);
}

/** 登入名單：網站還沒啟用時只有部署設定指定、可以發起啟用的帳號；啟用後看職位權限（使用者 2026-12-28） */
export function accountAccessOf(r: Roles, email: string | undefined, initiators: string[]): { view: boolean; export: boolean } {
  if (!r.active) {
    const ok = !!email && initiators.includes(normEmail(email));
    return { view: ok, export: ok };
  }
  return { view: hasPower(r, 'doc.send') || hasPower(r, 'personnel.manage') || hasPower(r, 'office.manage'), export: hasPower(r, 'personnel.manage') };
}

export { hasPower };
