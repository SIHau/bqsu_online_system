import { applySittingOp, banqiaoCouncil, memberFor, mergePersonnel, canManage, canOperate, cleanSettings, createSitting, defaultCouncil, PUBLIC_OPS, publicSettings, publicSitting, SITTING_OPS } from '@bqsu/core';
import type { CouncilSettings, OpContext, Power, SignedAction, Sitting, SittingOpType } from '@bqsu/core';
import type { Account, Device, Store } from './auth';
import { json } from './http';
import { checkAction, logEntry } from './log';
import type { LogEntry } from './log';

/**
 * 議事 API（/api/council/*）。網站是唯一的資料來源：網頁不在本機另存一份。
 *
 * - 每個能開會的機關一份議事設定（名冊、委員會、黨團顏色、法定人數與門檻）。
 * - 每場會議分開存，編輯附上版本；開會中的簽到、表決逐筆送。
 * - 每筆修改照登入模組的規則：登入憑證決定是誰、能不能做；裝置簽章連同帳號、裝置、時間寫進這場會議的紀錄。
 *   例外是無記名投票：紀錄只寫「誰投過」，不存簽章（簽章裡有選擇）。
 */

export interface Me {
  account: Account;
  device: Device;
}

export interface CouncilDeps {
  store: Store;
  /** 用登入憑證找出是誰 */
  whoami(req: Request): Promise<Me | null>;
  /** 這個帳號在這個機關有沒有某權限（治理帳本搬過來前，登入的人都當測試人員） */
  can(account: Account, power: Power, organ: string): Promise<boolean>;
  /** 能開會的機關（id、名稱） */
  organs(): Promise<Array<{ id: string; name: string }>>;
  now(): number;
  newId(): string;
  /** 通知正在看這個機關的畫面（開會、手機投票、投影）重新讀取；只送 id 與版本，不送內容 */
  notify?(organ: string, msg: LiveMessage): void;
  /**
   * 名冊改了：帶進人事，名冊上的人擔任學生議員（使用者 2026-12-28）。回傳問題時名冊不會存。
   * 只帶有學校帳號 email 的人。
   */
  syncRoster?(me: Me, organ: string, members: Array<{ email: string; name?: string }>, entry: LogEntry): Promise<string | null>;
  /** 人事任命的議員（網站還沒啟用時回 null）：自動加進名冊（使用者 2026-12-28） */
  personnelMembers?(organ: string): Promise<Array<{ email: string; name?: string }> | null>;
}

/** 即時通知：收到後各自帶自己的登入憑證重新讀取，所以通知本身不需要登入、也不含內容 */
export type LiveMessage = { kind: 'sitting'; id: string; version: number } | { kind: 'settings'; version: number };

/** 列表用的摘要 */
export interface SittingSummary {
  id: string;
  kind: Sitting['kind'];
  committee?: string;
  number: number;
  title: string;
  date: string;
  time: string;
  place: string;
  status: Sitting['status'];
  practice: boolean;
  term: string;
}

const summary = (s: Sitting): SittingSummary => ({
  id: s.id,
  kind: s.kind,
  ...(s.committee ? { committee: s.committee } : {}),
  number: s.number,
  title: s.title,
  date: s.date,
  time: s.time,
  place: s.place,
  status: s.status,
  practice: s.practice,
  term: s.term,
});

const K = {
  settings: (organ: string) => `council:settings:${organ}`,
  index: (organ: string) => `council:index:${organ}`,
  sitting: (id: string) => `council:sitting:${id}`,
  logCount: (scope: string) => `council:logn:${scope}`,
  log: (scope: string, n: number) => `council:log:${scope}:${String(n).padStart(6, '0')}`,
};

const ORGAN = /^[a-z0-9-]{1,40}$/;
const ID = /^[A-Za-z0-9_-]{1,40}$/;

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json();
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 紀錄：每筆一個鍵（Durable Object 單一值有大小上限） */
export interface CouncilLogEntry {
  n: number;
  type: string;
  actor: string;
  name?: string;
  deviceLabel?: string;
  at: string;
  /** 一般修改：原樣的裝置簽章與內容；無記名投票沒有 */
  entry?: LogEntry;
}

async function appendLog(store: Store, scope: string, e: Omit<CouncilLogEntry, 'n'>): Promise<void> {
  const n = ((await store.get<number>(K.logCount(scope))) ?? 0) + 1;
  await store.put(K.log(scope, n), { ...e, n });
  await store.put(K.logCount(scope), n);
}

export async function readLog(store: Store, scope: string): Promise<CouncilLogEntry[]> {
  const count = (await store.get<number>(K.logCount(scope))) ?? 0;
  const out: CouncilLogEntry[] = [];
  for (let n = 1; n <= count; n++) {
    const e = await store.get<CouncilLogEntry>(K.log(scope, n));
    if (e) out.push(e);
  }
  return out;
}

export async function handleCouncil(req: Request, path: string, deps: CouncilDeps): Promise<Response | null> {
  if (!path.startsWith('/api/council')) return null;
  const { store } = deps;
  const parts = path.split('/').filter(Boolean).slice(2); // ['council', ...] 之後
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const organs = await deps.organs();

  if (!parts.length && req.method === 'GET') return json({ organs });

  const organ = parts[0];
  const organInfo = organs.find((o) => o.id === organ);
  if (!ORGAN.test(organ) || !organInfo) return json({ error: '找不到這個機關' }, 404);

  // 先確認是誰，之後只碰本機儲存，同一個機關的修改不會交錯
  const me = await deps.whoami(req);
  let settings = (await store.get<CouncilSettings>(K.settings(organ))) ?? (organ === 'council' ? banqiaoCouncil(now) : defaultCouncil(organ, organInfo.name, now));
  // 人事任命的議員自動加進名冊，人事卸任的拿掉（手動加的不動）
  const appointed = deps.personnelMembers ? await deps.personnelMembers(organ) : null;
  if (appointed) {
    const merged = mergePersonnel(settings, appointed, deps.newId);
    if (merged) {
      settings = { ...merged, version: settings.version + 1, updatedAt: now };
      await store.put(K.settings(organ), settings);
      await appendLog(store, `settings:${organ}`, { type: 'council.member.personnel', actor: 'system', deviceLabel: '人事', at: now });
    }
  }
  // 名冊上的這個人：用學校帳號手動加入的議員，用登入的帳號對上
  const mine = me ? memberFor(settings, me.account) : undefined;
  if (me && mine && !mine.name && me.account.name) {
    // 手動加入時沒填姓名：本人第一次打開議事時補上 Google 帳號的名稱
    settings = { ...settings, members: settings.members.map((m) => (m.person === mine.person ? { ...m, name: me.account.name! } : m)), version: settings.version + 1, updatedAt: now };
    await store.put(K.settings(organ), settings);
    await appendLog(store, `settings:${organ}`, { type: 'council.member.name', actor: me.account.actor, name: me.account.name, deviceLabel: me.device.label, at: now });
  }
  /** 議事裡用的身分碼：名冊上用學校帳號加入的人，用名冊上的身分碼 */
  const actor = mine?.person ?? me?.account.actor ?? '';
  const canConvene = !!me && (await deps.can(me.account, 'meeting.convene', organ));
  const canAttend = !!me && (await deps.can(me.account, 'meeting.attend', organ));
  const ctx = (): OpContext => ({ actor, actorName: me!.account.name, device: me!.device.id, now, settings, canConvene, canAttend, newId: deps.newId });
  const index = (await store.get<string[]>(K.index(organ))) ?? [];
  const loadSitting = async (id: string) => (ID.test(id) ? store.get<Sitting>(K.sitting(id)) : undefined);
  /** 草稿只給能管理的人看；議事人員看完整版，其他人看公開版 */
  const view = (s: Sitting) => {
    if (me && canOperate({ actor, settings, canConvene }, s)) return s;
    // 無記名投票「誰投過」不公開，但本人（和受託人）要知道自己投過了
    const pub = publicSitting(s);
    if (!me) return pub;
    const votes = new Map(s.items.flatMap((i) => i.votes).map((v) => [v.id, v]));
    return { ...pub, items: pub.items.map((i) => ({ ...i, votes: i.votes.map((v) => ({ ...v, voted: (votes.get(v.id)?.voted ?? []).filter((p) => p === actor || v.proxies[p] === actor) })) })) };
  };
  const visible = (s: Sitting) => s.status !== 'draft' || (!!me && canManage({ actor, settings, canConvene }, s.kind, s.committee));

  // GET /api/council/<organ>：設定與會議列表
  if (parts.length === 1 && req.method === 'GET') {
    const sittings: SittingSummary[] = [];
    for (const id of index) {
      const s = await loadSitting(id);
      if (s && visible(s)) sittings.push(summary(s));
    }
    sittings.sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
    return json({ settings: canConvene ? settings : publicSettings(settings), sittings, canConvene, ...(actor ? { me: actor } : {}) });
  }

  if (!me && req.method !== 'GET') return json({ error: '尚未登入' }, 401);
  const signed = async (b: Record<string, unknown> | null, type: string) => {
    const r = checkAction(me!, b?.action, type, nowMs);
    return r;
  };

  // POST /api/council/<organ>/settings：改議事設定（名冊、委員會、黨團顏色、門檻）
  if (parts.length === 2 && parts[1] === 'settings' && req.method === 'POST') {
    if (!canConvene) return json({ error: '你沒有修改這個機關議事設定的權限' }, 403);
    const b = await readBody(req);
    const a = await signed(b, 'council.settings.update');
    if (!a.ok) return json({ error: a.problem }, 400);
    const body = a.action.body as { baseVersion?: unknown; settings?: unknown };
    if (body.baseVersion !== settings.version) return json({ error: '別人剛改過議事設定，請看過最新的內容再改', latest: settings }, 409);
    const r = cleanSettings(body.settings, settings);
    if (!r.ok) return json({ error: r.problem }, 400);
    const next: CouncilSettings = { ...r.settings, organ, version: settings.version + 1, updatedAt: now };
    const entry = logEntry(me!, a.action, nowMs);
    if (deps.syncRoster) {
      // 來自人事任命的人已經有任期，不用再帶回人事
      const members = next.members.filter((m) => m.email && m.source !== 'personnel').map((m) => ({ email: m.email!.toLowerCase(), ...(m.name ? { name: m.name } : {}) }));
      const problem = await deps.syncRoster(me!, organ, members, entry);
      if (problem) return json({ error: `名冊帶不進人事：${problem}` }, 403);
    }
    await store.put(K.settings(organ), next);
    deps.notify?.(organ, { kind: 'settings', version: next.version });
    await appendLog(store, `settings:${organ}`, { type: a.action.type, actor: me!.account.actor, name: me!.account.name, deviceLabel: me!.device.label, at: now, entry });
    return json({ settings: next });
  }

  // POST /api/council/<organ>/sittings：建立會議
  if (parts.length === 2 && parts[1] === 'sittings' && req.method === 'POST') {
    const b = await readBody(req);
    const a = await signed(b, 'council.sitting.create');
    if (!a.ok) return json({ error: a.problem }, 400);
    const existing: Sitting[] = [];
    for (const id of index) {
      const s = await loadSitting(id);
      if (s) existing.push(s);
    }
    const r = createSitting({ ...ctx(), existing }, a.action.body);
    if (!r.ok) return json({ error: r.problem }, r.status);
    await store.put(K.sitting(r.sitting.id), r.sitting);
    await store.put(K.index(organ), [...index, r.sitting.id]);
    await logSittingOp(store, me!, a.action, nowMs, r.sitting.id, false);
    return json({ sitting: r.sitting });
  }

  if (parts[1] !== 'sittings' || !parts[2]) return json({ error: '找不到' }, 404);
  const sitting = await loadSitting(parts[2]);
  if (!sitting || sitting.organ !== organ || !visible(sitting)) return json({ error: '找不到這場會議' }, 404);

  // GET /api/council/<organ>/sittings/<id>
  if (parts.length === 3 && req.method === 'GET') return json({ sitting: view(sitting) });

  // GET /api/council/<organ>/sittings/<id>/log：公開的只有表決與會議進度；議事人員看全部
  if (parts.length === 4 && parts[3] === 'log' && req.method === 'GET') {
    const all = await readLog(store, sitting.id);
    const full = !!me && canOperate({ actor, settings, canConvene }, sitting);
    return json({ log: full ? all : all.filter((e) => PUBLIC_OPS.includes(e.type)).map(({ entry: _e, deviceLabel: _d, ...e }) => e) });
  }

  // POST /api/council/<organ>/sittings/<id>：一個動作
  if (parts.length === 3 && req.method === 'POST') {
    const b = await readBody(req);
    const type = (b?.action as Partial<SignedAction> | undefined)?.type as SittingOpType;
    if (!SITTING_OPS.includes(type) || type === 'council.sitting.create') return json({ error: '不認得的動作' }, 400);
    const a = await signed(b, type);
    if (!a.ok) return json({ error: a.problem }, 400);
    const body = a.action.body as Record<string, unknown>;
    if (body?.sittingId !== sitting.id) return json({ error: '簽章裡的會議不符' }, 400);
    const r = applySittingOp(ctx(), sitting, type, body);
    if (!r.ok) return json({ error: r.problem, ...(r.latest ? { latest: view(r.latest) } : {}) }, r.status);
    const secretCast = type === 'council.vote.cast' && isSecretVote(sitting, String(body.voteId));
    if (r.deleted) {
      await store.delete(K.sitting(sitting.id));
      await store.put(K.index(organ), index.filter((id) => id !== sitting.id));
    } else await store.put(K.sitting(sitting.id), r.sitting);
    await logSittingOp(store, me!, a.action, nowMs, sitting.id, secretCast);
    if (!r.deleted && r.sitting.status !== 'draft') deps.notify?.(organ, { kind: 'sitting', id: r.sitting.id, version: r.sitting.version });
    return json(r.deleted ? { deleted: true } : { sitting: view(r.sitting) });
  }

  return json({ error: '找不到' }, 404);
}

function isSecretVote(s: Sitting, voteId: string): boolean {
  const v = s.items.flatMap((i) => i.votes).find((x) => x.id === voteId);
  return v?.method === 'ballot';
}

async function logSittingOp(store: Store, me: Me, action: SignedAction, nowMs: number, scope: string, secret: boolean): Promise<void> {
  const base = { type: action.type, actor: me.account.actor, name: me.account.name, deviceLabel: me.device.label, at: new Date(nowMs).toISOString() };
  // 無記名投票：只記誰投過，不存簽章（簽章裡有選擇）
  await appendLog(store, scope, secret ? base : { ...base, entry: logEntry(me, action, nowMs) });
}
