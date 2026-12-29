import type { CouncilSettings, SittingKind } from './settings';
import {
  allowedMethods,
  CHOICES,
  defaultTitle,
  evaluateVote,
  freezeRoll,
  ITEM_KINDS,
  presentList,
  proxyAllowed,
  READINGS,
  resultText,
  rollOf,
  SECTIONS,
  VOTE_METHODS,
  zeroCounts,
} from './sitting';
import type { AgendaItem, AttendanceStatus, Counts, Proposer, Sitting, Vote, VoteResult } from './sitting';

/**
 * 議事的每一個修改都是一個「動作」，伺服器與網頁用同一個函式套用（applySittingOp）。
 * 開會前的編輯（基本資料、議程）附上讀到時的版本，版本對不上就擋下，避免兩台裝置互蓋；
 * 開會中的即時操作（簽到、表決、宣告）逐筆送，不需要版本。
 */

export const SITTING_OPS = [
  'council.sitting.create',
  'council.sitting.update',
  'council.sitting.publish',
  'council.sitting.open',
  'council.sitting.close',
  'council.sitting.cancel',
  'council.attend.set',
  'council.attend.signin',
  'council.attend.proxy',
  'council.observer.signin',
  'council.item.current',
  'council.vote.open',
  'council.vote.cast',
  'council.vote.manual',
  'council.vote.close',
  'council.vote.declare',
  'council.vote.discard',
  'council.vote.correct',
] as const;
export type SittingOpType = (typeof SITTING_OPS)[number];

/** 公開的紀錄種類（表決相關與會議進度）；其餘只有這個機關的議事人員看得到 */
export const PUBLIC_OPS: string[] = [
  'council.sitting.publish',
  'council.sitting.open',
  'council.sitting.close',
  'council.sitting.cancel',
  'council.vote.open',
  'council.vote.close',
  'council.vote.declare',
  'council.vote.discard',
  'council.vote.correct',
];

export interface OpContext {
  actor: string;
  /** 送出者顯示的姓名（列席簽到用） */
  actorName?: string;
  device?: string;
  now: string;
  settings: CouncilSettings;
  /** 這個機關的「建立會議」權限（或測試人員、管理員） */
  canConvene: boolean;
  /** 「列席」權限 */
  canAttend: boolean;
  /** 同機關已有的會議（算第幾次用） */
  existing?: Array<Pick<Sitting, 'kind' | 'committee' | 'term' | 'status' | 'practice'>>;
  newId(): string;
}

export type OpResult = { ok: true; sitting: Sitting; deleted?: boolean } | { ok: false; status: number; problem: string; latest?: Sitting };

const fail = (problem: string, status = 400, latest?: Sitting): OpResult => ({ ok: false, status, problem, latest });
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max) : '');
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v: unknown): v is string => typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v);

/** 議長或該委員會召委 */
export function defaultChair(settings: CouncilSettings, kind: SittingKind, committee?: string): string {
  if (kind === 'committee') return settings.members.find((m) => committee && m.convenes.includes(committee))?.person ?? '';
  return settings.members.find((m) => m.roles.includes('speaker'))?.person ?? '';
}

export const chairOf = (settings: CouncilSettings, s: Sitting) => s.chair || defaultChair(settings, s.kind, s.committee);

/** 能建立、編輯、公告這場會議：有建立會議權限，或委員會會議的召委 */
export function canManage(ctx: Pick<OpContext, 'actor' | 'settings' | 'canConvene'>, kind: SittingKind, committee?: string): boolean {
  if (ctx.canConvene) return true;
  return kind === 'committee' && !!committee && !!ctx.settings.members.find((m) => m.person === ctx.actor)?.convenes.includes(committee);
}

/** 能操作開會（簽到、開始表決、宣告）：管理者、主席、紀錄、指定的議事人員 */
export const canOperate = (ctx: Pick<OpContext, 'actor' | 'settings' | 'canConvene'>, s: Sitting) =>
  canManage(ctx, s.kind, s.committee) || ctx.actor === chairOf(ctx.settings, s) || ctx.actor === s.recorder || s.staff.includes(ctx.actor);

/**
 * 看得到這場會議：草稿只有能管理的人；測試會議只有相關人員（應出席的議員、議事人員、建立的人、有列席權限的人，
 * 使用者 2026-12-29）；其他會議公告後都公開。
 */
export function canSee(ctx: Pick<OpContext, 'actor' | 'settings' | 'canConvene' | 'canAttend'>, s: Sitting): boolean {
  if (s.status === 'draft') return !!ctx.actor && canManage(ctx, s.kind, s.committee);
  if (!s.practice) return true;
  if (!ctx.actor) return false;
  const roll = s.roll.length ? s.roll : freezeRoll(ctx.settings, s.kind, s.committee);
  return ctx.canAttend || ctx.actor === s.createdBy || canOperate(ctx, s) || roll.some((x) => x.person === ctx.actor);
}

function cleanProposer(v: unknown): Proposer | undefined {
  const p = v as Partial<Proposer> | null;
  const id = str(p?.id, 140);
  const name = str(p?.name, 40);
  if (!p || !id || !name) return undefined;
  return { kind: p.kind === 'organ' ? 'organ' : 'member', id, name };
}

/** 議程：送來的議案整理後，表決紀錄一律沿用伺服器上的（網頁不能用編輯議程改表決） */
function mergeItems(input: unknown, old: AgendaItem[]): AgendaItem[] | string {
  if (!Array.isArray(input) || input.length > 200) return '議程格式不正確';
  const out: AgendaItem[] = [];
  for (const raw of input) {
    const x = raw as Partial<AgendaItem>;
    const id = str(x?.id, 40);
    if (!id || out.some((i) => i.id === id)) return '議案要有不重複的代號';
    const section = SECTIONS.find((s) => s.id === x.section)?.id;
    const kind = ITEM_KINDS.find((k) => k.id === x.kind)?.id;
    if (!section || !kind) return '議案的段落或種類不正確';
    const prev = old.find((i) => i.id === id);
    out.push({
      id,
      section,
      kind,
      title: str(x.title, 500),
      ...(cleanProposer(x.proposer) ? { proposer: cleanProposer(x.proposer) } : {}),
      cosigners: (Array.isArray(x.cosigners) ? x.cosigners : []).map(cleanProposer).filter((p): p is Proposer => !!p).slice(0, 100),
      explanation: str(x.explanation, 5000),
      reading: (READINGS as readonly string[]).includes(x.reading as string) ? (x.reading as AgendaItem['reading']) : '',
      note: str(x.note, 2000),
      ...(str(x.billId, 80) ? { billId: str(x.billId, 80) } : {}),
      votes: prev?.votes ?? [],
    });
  }
  for (const o of old) if (o.votes.length && !out.some((i) => i.id === o.id)) return `「${o.title || '議案'}」已經有表決紀錄，不能刪除`;
  return out;
}

const roleOk = (settings: CouncilSettings, p: string) => !p || settings.members.some((m) => m.person === p);

/** 建立會議 */
export function createSitting(ctx: OpContext, body: unknown): OpResult {
  const b = (body ?? {}) as Record<string, unknown>;
  const kind = (['regular', 'extraordinary', 'committee'] as SittingKind[]).find((k) => k === b.kind);
  if (!kind) return fail('會議種類不正確');
  const committee = kind === 'committee' ? str(b.committee, 40) : '';
  if (kind === 'committee' && !ctx.settings.committees.some((c) => c.id === committee)) return fail('請選擇委員會');
  if (!canManage(ctx, kind, committee)) return fail('你沒有建立這種會議的權限', 403);
  if (!isDate(b.date)) return fail('請填開會日期');
  const practice = b.practice === true;
  const term = ctx.settings.term;
  const number =
    (ctx.existing ?? []).filter((s) => s.kind === kind && (s.committee ?? '') === committee && s.term === term && s.status !== 'cancelled' && s.practice === practice).length + 1;
  const sitting: Sitting = {
    id: ctx.newId(),
    organ: ctx.settings.organ,
    kind,
    ...(committee ? { committee } : {}),
    number,
    title: str(b.title, 60) || defaultTitle(kind, number),
    date: b.date,
    time: isTime(b.time) ? b.time : ctx.settings.defaultTime,
    place: str(b.place, 60),
    status: 'draft',
    practice,
    chair: defaultChair(ctx.settings, kind, committee),
    recorder: '',
    staff: [],
    observers: '',
    observerSignIns: [],
    roll: [],
    attendance: {},
    items: [],
    term,
    version: 1,
    createdAt: ctx.now,
    createdBy: ctx.actor,
  };
  return { ok: true, sitting };
}

/** 對既有的會議套用一個動作 */
export function applySittingOp(ctx: OpContext, s: Sitting, type: SittingOpType, body: unknown): OpResult {
  const b = (body ?? {}) as Record<string, unknown>;
  const manage = canManage(ctx, s.kind, s.committee);
  const operate = canOperate(ctx, s);
  const next: Sitting = structuredClone(s);
  next.version = s.version + 1;
  const done = (): OpResult => ({ ok: true, sitting: next });
  const live = s.status === 'open';

  switch (type) {
    case 'council.sitting.update': {
      if (!manage) return fail('你沒有編輯這場會議的權限', 403);
      if (s.status === 'closed' || s.status === 'cancelled') return fail('已散會或撤銷的會議不能再編輯');
      if (b.baseVersion !== s.version) return fail('別人剛改過這場會議，請看過最新的內容再改', 409, s);
      const p = (b.patch ?? {}) as Record<string, unknown>;
      if (p.title !== undefined) next.title = str(p.title, 60) || defaultTitle(s.kind, s.number);
      if (p.date !== undefined) {
        if (!isDate(p.date)) return fail('日期格式不正確');
        next.date = p.date;
      }
      if (p.time !== undefined) {
        if (!isTime(p.time)) return fail('時間格式不正確');
        next.time = p.time;
      }
      if (p.place !== undefined) next.place = str(p.place, 60);
      if (p.observers !== undefined) next.observers = str(p.observers, 500);
      for (const k of ['chair', 'recorder'] as const)
        if (p[k] !== undefined) {
          const v = str(p[k], 140);
          if (k === 'chair' && !roleOk(ctx.settings, v)) return fail('主席要是名冊上的議員');
          next[k] = v;
        }
      if (p.staff !== undefined) next.staff = (Array.isArray(p.staff) ? p.staff : []).map((x) => str(x, 140)).filter(Boolean).slice(0, 20);
      if (p.items !== undefined) {
        const items = mergeItems(p.items, s.items);
        if (typeof items === 'string') return fail(items);
        next.items = items;
        if (next.current && !items.some((i) => i.id === next.current)) delete next.current;
      }
      return done();
    }
    case 'council.sitting.publish':
      if (!manage) return fail('你沒有公告這場會議的權限', 403);
      if (s.status !== 'draft') return fail('只有草稿可以公告');
      next.status = 'published';
      next.publishedAt = ctx.now;
      return done();
    case 'council.sitting.open':
      if (!operate) return fail('你沒有主持這場會議的權限', 403);
      if (s.status !== 'draft' && s.status !== 'published') return fail('這場會議已經開過了');
      next.status = 'open';
      next.openedAt = ctx.now;
      next.roll = freezeRoll(ctx.settings, s.kind, s.committee);
      // 開會前登記的委託只留名單上的人
      next.attendance = Object.fromEntries(Object.entries(s.attendance).filter(([p]) => next.roll.some((r) => r.person === p)));
      return done();
    case 'council.sitting.close':
      if (!operate) return fail('你沒有主持這場會議的權限', 403);
      if (!live) return fail('這場會議不在開會中');
      if (s.items.some((i) => i.votes.some((v) => v.status !== 'declared'))) return fail('還有表決沒有宣告結果，請先宣告或放棄');
      next.status = 'closed';
      next.closedAt = ctx.now;
      // 沒簽到也沒請假的記為缺席
      for (const r of s.roll) if (!next.attendance[r.person]) next.attendance[r.person] = { status: 'absent', at: ctx.now, by: ctx.actor };
      return done();
    case 'council.sitting.cancel':
      if (!manage) return fail('你沒有撤銷這場會議的權限', 403);
      if (s.status === 'open' || s.status === 'closed') return fail('開會中或已散會的會議不能撤銷');
      if (s.status === 'draft') return { ok: true, sitting: s, deleted: true };
      next.status = 'cancelled';
      return done();

    case 'council.attend.set': {
      if (!operate) return fail('你沒有記錄出缺席的權限', 403);
      if (s.status !== 'open' && s.status !== 'published') return fail('會議公告後才能記錄出缺席');
      const person = str(b.person, 140);
      const status = (['present', 'leave', 'absent'] as AttendanceStatus[]).find((x) => x === b.status);
      if (!status) return fail('出缺席狀態不正確');
      return setAttendance(ctx, s, next, person, status, str(b.proxy, 140));
    }
    case 'council.attend.signin':
      // 議員掃 QR code 登入後自己簽到
      if (!live) return fail('會議還沒開始');
      if (!s.roll.some((r) => r.person === ctx.actor)) return fail('你不是這場會議的議員', 403);
      if (s.attendance[ctx.actor]?.status === 'present') return { ok: true, sitting: s };
      return setAttendance(ctx, s, next, ctx.actor, 'present', '');
    case 'council.attend.proxy': {
      // 請假的議員自己委託；proxy 空白是取消委託
      if (s.status !== 'open' && s.status !== 'published') return fail('會議公告後才能委託');
      const proxy = str(b.proxy, 140);
      if (!proxy) {
        if (s.attendance[ctx.actor]?.status !== 'leave') return fail('你沒有委託');
        delete next.attendance[ctx.actor];
        return done();
      }
      return setAttendance(ctx, s, next, ctx.actor, 'leave', proxy);
    }
    case 'council.observer.signin': {
      if (!live) return fail('會議還沒開始');
      if (!operate && !ctx.canAttend) return fail('你沒有列席的權限', 403);
      const name = (operate ? str(b.name, 40) : '') || ctx.actorName || '';
      if (!name) return fail('請填列席者姓名');
      if (s.observerSignIns.some((o) => o.name === name)) return { ok: true, sitting: s };
      next.observerSignIns.push({ name, at: ctx.now, by: ctx.actor });
      return done();
    }
    case 'council.item.current': {
      if (!operate) return fail('你沒有主持這場會議的權限', 403);
      const id = str(b.itemId, 40);
      if (!s.items.some((i) => i.id === id)) return fail('找不到這個議案', 404);
      next.current = id;
      return done();
    }
  }

  // ---------- 表決 ----------
  const item = next.items.find((i) => i.id === str(b.itemId, 40)) ?? next.items.find((i) => i.votes.some((v) => v.id === str(b.voteId, 40)));
  if (!item) return fail('找不到這個議案', 404);
  if (type === 'council.vote.open') {
    if (!operate) return fail('你沒有主持表決的權限', 403);
    if (!live) return fail('會議還沒開始');
    const method = VOTE_METHODS.find((m) => m.id === b.method)?.id;
    if (!method || !allowedMethods(item).includes(method)) return fail(item.kind === 'personnel' ? '人事案只能用無記名投票' : '表決方式不正確');
    if (next.items.some((i) => i.votes.some((v) => v.status === 'open'))) return fail('上一個表決還沒結束');
    const proxies = proxyAllowed(item, method);
    const eligible = presentList(s, s.roll, { proxies });
    const vote: Vote = {
      id: ctx.newId(),
      question: str(b.question, 300),
      method,
      phone: method !== 'consent' && b.phone === true,
      openedAt: ctx.now,
      openedBy: ctx.actor,
      eligible,
      proxies: proxies ? Object.fromEntries(eligible.filter((p) => s.attendance[p]?.status === 'leave').map((p) => [p, s.attendance[p]!.proxy!])) : {},
      status: 'open',
      ballots: {},
      secretCounts: zeroCounts(),
      voted: [],
      manual: zeroCounts(),
      objection: false,
      chairCast: '',
      corrections: [],
    };
    item.votes.push(vote);
    next.current = item.id;
    return done();
  }
  const vote = item.votes.find((v) => v.id === str(b.voteId, 40));
  if (!vote) return fail('找不到這次表決', 404);
  const secret = VOTE_METHODS.find((m) => m.id === vote.method)!.secret;

  switch (type) {
    case 'council.vote.cast': {
      if (vote.status !== 'open' || !vote.phone) return fail('這次表決不開放手機投票，或已經結束');
      const choice = CHOICES.find((c) => c === b.choice);
      if (!choice) return fail('請選擇贊成、反對或棄權');
      const forWhom = str(b.for, 140) || ctx.actor;
      if (forWhom !== ctx.actor && vote.proxies[forWhom] !== ctx.actor) return fail('你沒有受託代這位議員投票', 403);
      if (forWhom === ctx.actor && vote.proxies[ctx.actor]) return fail('你已經委託別人代投');
      if (!vote.eligible.includes(forWhom)) return fail('不在這次表決的出席名單（開始表決後才簽到的不算）', 403);
      if (secret) {
        // 無記名：只記誰投過與票數，不記個人選擇，所以投了就不能改
        if (vote.voted.includes(forWhom)) return fail('無記名投票投了就不能改');
        vote.voted.push(forWhom);
        vote.secretCounts[choice] += 1;
      } else {
        // 記名：表決結束前可以改，以最後一次為準
        vote.ballots[forWhom] = { choice, at: ctx.now, source: 'phone', ...(forWhom !== ctx.actor ? { by: ctx.actor } : {}), ...(ctx.device ? { device: ctx.device } : {}) };
      }
      return done();
    }
    case 'council.vote.manual': {
      if (!operate) return fail('你沒有主持表決的權限', 403);
      if (vote.status === 'declared') return fail('已宣告的表決不能再改，請用更正');
      if (b.counts !== undefined) {
        const c = b.counts as Partial<Counts>;
        for (const k of CHOICES) {
          const n = c?.[k];
          if (!Number.isInteger(n) || (n as number) < 0 || (n as number) > 1000) return fail('票數要是 0 以上的整數');
          vote.manual[k] = n as number;
        }
      }
      if (b.ballots !== undefined) {
        if (secret) return fail('無記名投票不能逐人登記');
        for (const [p, ch] of Object.entries((b.ballots ?? {}) as Record<string, unknown>)) {
          if (!vote.eligible.includes(p)) return fail('只能登記這次表決出席名單上的議員');
          if (vote.ballots[p]?.source === 'phone') return fail('議員用手機投的票不能由主席端修改');
          if (ch === null) delete vote.ballots[p];
          else {
            const choice = CHOICES.find((c) => c === ch);
            if (!choice) return fail('請選擇贊成、反對或棄權');
            vote.ballots[p] = { choice, at: ctx.now, source: 'chair', by: ctx.actor };
          }
        }
      }
      if (b.objection !== undefined) vote.objection = b.objection === true;
      if (b.chairCast !== undefined) vote.chairCast = b.chairCast === 'yes' || b.chairCast === 'no' ? b.chairCast : '';
      if (b.question !== undefined) vote.question = str(b.question, 300);
      return done();
    }
    case 'council.vote.close':
      if (!operate) return fail('你沒有主持表決的權限', 403);
      if (vote.status !== 'open') return fail('這次表決已經結束');
      vote.status = 'closed';
      return done();
    case 'council.vote.declare': {
      if (!operate) return fail('你沒有主持表決的權限', 403);
      if (vote.status === 'declared') return fail('已經宣告過了');
      const { evaluation } = evaluateVote(ctx.settings, s.kind, s.roll.length, vote);
      const ov = b.override as { outcome?: unknown; reason?: unknown } | undefined;
      let result: VoteResult;
      if (ov) {
        // 特殊門檻（例：修改章程）由主席現場確認，寫下依據
        const outcome = ov.outcome === 'passed' ? 'passed' : ov.outcome === 'failed' ? 'failed' : null;
        const reason = str(ov.reason, 200);
        if (!outcome || !reason) return fail('主席確認結果時要選通過或不通過，並寫下依據');
        const counts = evaluation.kind === 'passed' || evaluation.kind === 'failed' ? evaluation.counts : tallyOrZero(vote);
        result = { outcome, counts, present: vote.eligible.length, text: resultText(vote, outcome, counts, item, reason), override: reason, at: ctx.now, by: ctx.actor };
      } else {
        if (evaluation.kind !== 'passed' && evaluation.kind !== 'failed') return fail(evaluation.text);
        result = { outcome: evaluation.kind, counts: evaluation.counts, present: vote.eligible.length, text: resultText(vote, evaluation.kind, evaluation.counts, item), at: ctx.now, by: ctx.actor };
      }
      vote.status = 'declared';
      vote.result = result;
      return done();
    }
    case 'council.vote.discard':
      // 使用者決定維持現狀：放棄的表決直接刪除（紀錄裡仍有開始與放棄兩筆）
      if (!operate) return fail('你沒有主持表決的權限', 403);
      if (vote.status === 'declared') return fail('已宣告的表決不能放棄，請用更正');
      item.votes = item.votes.filter((v) => v.id !== vote.id);
      return done();
    case 'council.vote.correct': {
      // 紀錄可以自行更正；每次更正留下理由，原結果保留
      if (!(manage || ctx.actor === s.recorder)) return fail('只有這場會議的紀錄或議事管理者可以更正', 403);
      if (vote.status !== 'declared' || !vote.result) return fail('只有已宣告的表決可以更正');
      const reason = str(b.reason, 300);
      if (!reason) return fail('請寫更正的理由');
      const outcome = b.outcome === 'passed' ? 'passed' : b.outcome === 'failed' ? 'failed' : null;
      if (!outcome) return fail('請選更正後的結果');
      const c = (b.counts ?? vote.result.counts) as Partial<Counts>;
      const counts = zeroCounts();
      for (const k of CHOICES) {
        if (!Number.isInteger(c[k]) || (c[k] as number) < 0) return fail('票數要是 0 以上的整數');
        counts[k] = c[k] as number;
      }
      vote.corrections.push({ at: ctx.now, by: ctx.actor, reason, result: { ...vote.result, outcome, counts, text: resultText(vote, outcome, counts, item), at: ctx.now, by: ctx.actor } });
      return done();
    }
  }
  return fail('不認得的動作');
}

const tallyOrZero = (v: Vote): Counts => {
  const c = zeroCounts();
  for (const b of Object.values(v.ballots)) c[b.choice] += 1;
  for (const k of CHOICES) c[k] += v.secretCounts[k] + v.manual[k];
  return c;
};

function setAttendance(ctx: OpContext, s: Sitting, next: Sitting, person: string, status: AttendanceStatus, proxy: string): OpResult {
  const roll = rollOf(ctx.settings, s);
  if (!roll.some((r) => r.person === person)) return fail('不是這場會議的議員');
  if (proxy) {
    if (status !== 'leave') return fail('只有請假的議員可以委託');
    if (proxy === person || !roll.some((r) => r.person === proxy)) return fail('受託人要是同一場會議的其他議員');
    // 受託人自己也委託了別人：不能再轉委託
    if (s.attendance[proxy]?.status === 'leave') return fail('受託人已經請假，不能受託');
  }
  next.attendance[person] = { status, at: ctx.now, by: ctx.actor, ...(proxy ? { proxy } : {}) };
  // 本人到場簽到時，別人委託給他的不受影響；本人自己的委託失效（status 變成 present）
  if (status === 'leave') for (const [p, a] of Object.entries(next.attendance)) if (a.proxy === person) delete next.attendance[p].proxy;
  return { ok: true, sitting: next };
}

/** 公開版：拿掉 email 與無記名投票「誰投過」（使用者決定不公開），草稿不公開由呼叫端決定 */
export function publicSitting(s: Sitting): Sitting {
  return {
    ...s,
    roll: s.roll.map(({ email: _e, ...r }) => r),
    items: s.items.map((i) => ({ ...i, votes: i.votes.map((v) => ({ ...v, voted: [], ballots: Object.fromEntries(Object.entries(v.ballots).map(([p, x]) => [p, withoutDevice(x)])) })) })),
  };
}


const withoutDevice = ({ device: _d, ...b }: Vote['ballots'][string]) => b;
