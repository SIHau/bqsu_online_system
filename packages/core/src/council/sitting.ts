import { memberName, memberTitles, sortedMembers, SITTING_KIND_NAMES } from './settings';
import type { CouncilSettings, SittingKind } from './settings';

/**
 * 會議、議程與表決的資料。會議依狀態走：草稿 → 已公告 → 開會中 → 已散會（或撤銷）。
 * 開會時把當時的議員名單凍結在 roll，之後名冊或人事變動不影響這場的紀錄。
 */

export type SittingStatus = 'draft' | 'published' | 'open' | 'closed' | 'cancelled';

export const SITTING_STATUS_NAMES: Record<SittingStatus, string> = {
  draft: '草稿',
  published: '已公告',
  open: '開會中',
  closed: '已散會',
  cancelled: '已撤銷',
};

/** 議事日程的段落（議事規則第七條、第十二條），依這個次序排 */
export const SECTIONS = [
  { id: 'report', name: '報告事項' },
  { id: 'interpellation', name: '質詢事項' },
  { id: 'discussion', name: '討論事項' },
  { id: 'election', name: '選舉事項' },
  { id: 'extempore', name: '臨時提案' },
] as const;
export type SectionId = (typeof SECTIONS)[number]['id'];

export const ITEM_KINDS = [
  { id: 'general', name: '一般議案' },
  { id: 'law', name: '法律案' },
  { id: 'budget', name: '預算案' },
  { id: 'personnel', name: '人事案' },
  { id: 'report', name: '報告' },
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number]['id'];

export const READINGS = ['', '一讀', '二讀', '三讀'] as const;
export type Reading = (typeof READINGS)[number];

/** 提案人可以是議員或機關（例：學生會） */
export interface Proposer {
  kind: 'member' | 'organ';
  /** 議員的身分碼，或機關 id */
  id: string;
  name: string;
}

export type VoteMethod = 'consent' | 'hands' | 'ballot' | 'rollcall';

/** 議事規則第三十二條：口頭、舉手、投票、點名 */
export const VOTE_METHODS: Array<{ id: VoteMethod; name: string; secret: boolean }> = [
  { id: 'consent', name: '無異議', secret: false },
  { id: 'hands', name: '舉手表決', secret: false },
  { id: 'ballot', name: '投票表決（無記名）', secret: true },
  { id: 'rollcall', name: '點名表決', secret: false },
];

export type Choice = 'yes' | 'no' | 'abstain';
export const CHOICES: Choice[] = ['yes', 'no', 'abstain'];
export type Counts = Record<Choice, number>;
export const zeroCounts = (): Counts => ({ yes: 0, no: 0, abstain: 0 });

/** 記名表決的一票 */
export interface Ballot {
  choice: Choice;
  at: string;
  /** phone：議員（或受託人）用手機投的，主席端不能改；chair：主席或議事人員現場補登 */
  source: 'phone' | 'chair';
  /** 代理投票時，實際投票的受託人 */
  by?: string;
  device?: string;
}

export interface VoteResult {
  outcome: 'passed' | 'failed';
  counts: Counts;
  present: number;
  /** 寫進決議的文字 */
  text: string;
  /** 主席現場確認的特殊門檻（不照設定的門檻算） */
  override?: string;
  at: string;
  by: string;
}

export interface Correction {
  at: string;
  by: string;
  reason: string;
  result: VoteResult;
}

export interface Vote {
  id: string;
  question: string;
  method: VoteMethod;
  /** 用議員手機投票 */
  phone: boolean;
  openedAt: string;
  openedBy: string;
  /** 開始表決時的出席名單（含可以代理的委託人）；之後才簽到的不算 */
  eligible: string[];
  /** 委託人 → 受託人（只在這次表決有效） */
  proxies: Record<string, string>;
  status: 'open' | 'closed' | 'declared';
  /** 記名表決：每人一票（議員身分碼 → 票） */
  ballots: Record<string, Ballot>;
  /** 無記名：手機投票的票數；誰投過另外記在 voted，不公開 */
  secretCounts: Counts;
  voted: string[];
  /** 手動輸入的票數（沒用手機的舉手表決、紙本投票），每次修改都留紀錄 */
  manual: Counts;
  /** 無異議表決時有沒有人提出異議 */
  objection: boolean;
  /** 可否同數或相差一票時主席的決定（議事規則第三十三條之一） */
  chairCast: '' | 'yes' | 'no';
  result?: VoteResult;
  corrections: Correction[];
}

export interface AgendaItem {
  id: string;
  section: SectionId;
  kind: ItemKind;
  /** 案由 */
  title: string;
  proposer?: Proposer;
  cosigners: Proposer[];
  /** 說明，每行一點 */
  explanation: string;
  reading: Reading;
  /** 決議的補充文字；通過與否以表決結果為準 */
  note: string;
  /** 從網站法案帶入時，法案的 id */
  billId?: string;
  votes: Vote[];
}

export type AttendanceStatus = 'present' | 'leave' | 'absent';

export interface Attendance {
  status: AttendanceStatus;
  at: string;
  /** 誰記的：本人掃 QR code 登入時是本人，主席端代為簽到時是主席或議事人員 */
  by: string;
  /** 請假時委託投票的受託人 */
  proxy?: string;
}

/** 開會時凍結的名單 */
export interface RollEntry {
  person: string;
  name: string;
  email?: string;
  titles: string[];
  party?: string;
  order: number;
}

export interface Sitting {
  id: string;
  organ: string;
  kind: SittingKind;
  committee?: string;
  /** 第幾次（同機關、同種類、同屆） */
  number: number;
  /** 例：第三次常務會議 */
  title: string;
  date: string;
  time: string;
  place: string;
  status: SittingStatus;
  /** 測試會議：不算正式紀錄，只有相關人員看得到（見 ops.ts 的 canSee） */
  practice: boolean;
  /** 主席（身分碼）；空白時為議長或該委員會召委 */
  chair: string;
  /** 紀錄（身分碼）：可以自行更正表決結果 */
  recorder: string;
  /** 可以操作開會（簽到、開始表決、宣告）的議事人員 */
  staff: string[];
  /** 列席者（文字） */
  observers: string;
  /** 列席簽到：不算進法定人數 */
  observerSignIns: Array<{ name: string; at: string; by: string }>;
  roll: RollEntry[];
  attendance: Record<string, Attendance>;
  items: AgendaItem[];
  current?: string;
  term: string;
  version: number;
  createdAt: string;
  createdBy: string;
  publishedAt?: string;
  openedAt?: string;
  closedAt?: string;
}

// ---------- 名稱 ----------

const DIGITS = '〇一二三四五六七八九';
/** 1 → 一、12 → 十二、20 → 二十 */
export function chineseNumber(n: number): string {
  if (n <= 0 || !Number.isInteger(n)) return String(n);
  if (n < 10) return DIGITS[n];
  if (n < 20) return `十${n % 10 ? DIGITS[n % 10] : ''}`;
  if (n < 100) return `${DIGITS[Math.floor(n / 10)]}十${n % 10 ? DIGITS[n % 10] : ''}`;
  return String(n);
}

export const defaultTitle = (kind: SittingKind, n: number) => `第${chineseNumber(n)}次${kind === 'committee' ? '會議' : SITTING_KIND_NAMES[kind]}`;

/** 例：第十五屆學生議會第三次常務會議；委員會會議為 第十五屆學生議會財務委員會第一次會議 */
export function sittingName(settings: Pick<CouncilSettings, 'name' | 'committees'>, s: Pick<Sitting, 'term' | 'kind' | 'committee' | 'title' | 'number'>): string {
  const committee = s.kind === 'committee' && s.committee ? settings.committees.find((c) => c.id === s.committee)?.name ?? '' : '';
  return `${s.term}${settings.name}${committee}${s.title || defaultTitle(s.kind, s.number)}`;
}

export function orderedItems(s: Pick<Sitting, 'items'>): AgendaItem[] {
  const rank = (id: SectionId) => SECTIONS.findIndex((x) => x.id === id);
  return [...s.items].map((x, i) => ({ x, i })).sort((a, b) => rank(a.x.section) - rank(b.x.section) || a.i - b.i).map((e) => e.x);
}

/** 例：討論事項第二案 */
export function itemLabel(s: Pick<Sitting, 'items'>, item: AgendaItem): string {
  const same = orderedItems(s).filter((x) => x.section === item.section);
  return `${SECTIONS.find((x) => x.id === item.section)!.name}第${chineseNumber(same.indexOf(item) + 1)}案`;
}

/** 開會時凍結名單：大會為全體議員，委員會為該委員會委員 */
export function freezeRoll(settings: CouncilSettings, kind: SittingKind, committee?: string): RollEntry[] {
  return sortedMembers(settings)
    .filter((m) => kind !== 'committee' || (committee && m.committees.includes(committee)))
    .map((m, i) => ({
      person: m.person,
      name: memberName(m),
      ...(m.email ? { email: m.email } : {}),
      titles: memberTitles(settings, m),
      ...(m.party ? { party: m.party } : {}),
      order: i + 1,
    }));
}

/** 還沒開會時用名冊，開會後用凍結的名單 */
export const rollOf = (settings: CouncilSettings, s: Sitting): RollEntry[] => (s.status === 'draft' || s.status === 'published' ? freezeRoll(settings, s.kind, s.committee) : s.roll);

// ---------- 出席與法定人數 ----------

/** 出席：本人簽到，或請假但委託了已出席的受託人（使用者決定代理算出席） */
export function presentList(s: Pick<Sitting, 'attendance'>, roll: RollEntry[], opts: { proxies: boolean } = { proxies: true }): string[] {
  const here = (p: string) => s.attendance[p]?.status === 'present';
  return roll
    .map((r) => r.person)
    .filter((p) => here(p) || (opts.proxies && s.attendance[p]?.status === 'leave' && !!s.attendance[p]?.proxy && here(s.attendance[p]!.proxy!)));
}

export function quorumOf(settings: CouncilSettings, kind: SittingKind, total: number): number {
  const q = settings.quorum[kind];
  return Math.ceil((total * q.n) / q.d);
}

/** 只顯示、不擋（使用者決定）；全體人數用現任人數 */
export function quorumStatus(settings: CouncilSettings, s: Sitting) {
  const roll = rollOf(settings, s);
  const total = roll.length;
  const present = presentList(s, roll).length;
  const need = quorumOf(settings, s.kind, total);
  return { total, present, need, ok: total > 0 && present >= need };
}

/** 人事案與無記名投票不能代理 */
export const proxyAllowed = (item: Pick<AgendaItem, 'kind'>, method: VoteMethod) => item.kind !== 'personnel' && !VOTE_METHODS.find((m) => m.id === method)!.secret;

/** 人事案只能無記名投票（議事規則第三十二條第三項） */
export const allowedMethods = (item: Pick<AgendaItem, 'kind'>): VoteMethod[] => (item.kind === 'personnel' ? ['ballot'] : VOTE_METHODS.map((m) => m.id));

// ---------- 計票 ----------

export function tally(v: Vote): Counts {
  const c = zeroCounts();
  if (VOTE_METHODS.find((m) => m.id === v.method)!.secret) for (const k of CHOICES) c[k] = v.secretCounts[k];
  else for (const b of Object.values(v.ballots)) c[b.choice] += 1;
  for (const k of CHOICES) c[k] += v.manual[k];
  return c;
}

export type Evaluation =
  | { kind: 'objection'; text: string }
  | { kind: 'chair'; text: string }
  | { kind: 'invalid'; text: string }
  | { kind: 'passed' | 'failed'; text: string; counts: Counts };

/**
 * 依設定的門檻算出結果。法定人數不足只提醒、不擋（warnings）；表決方式與特殊門檻由主席現場決定。
 * present：開始表決時的出席人數（含代理）。
 */
export function evaluateVote(settings: CouncilSettings, kind: SittingKind, total: number, v: Vote): { evaluation: Evaluation; warnings: string[] } {
  const present = v.eligible.length;
  const warnings: string[] = [];
  const need = quorumOf(settings, kind, total);
  if (present < need) warnings.push(`出席 ${present} 人，未達法定人數 ${need} 人（${settings.quorum[kind].basis || '議事設定'}）`);
  if (v.method === 'consent')
    return { evaluation: v.objection ? { kind: 'objection', text: '有異議，請改用舉手、投票或點名表決' } : { kind: 'passed', text: '無異議通過', counts: zeroCounts() }, warnings };
  const counts = tally(v);
  const sum = counts.yes + counts.no + counts.abstain;
  if (sum > present) return { evaluation: { kind: 'invalid', text: `贊成、反對、棄權合計 ${sum} 人，超過出席 ${present} 人，請重新清點` }, warnings };
  const rule = kind === 'committee' ? settings.pass.committee : settings.pass.plenary;
  const enough = (y: number) => y * rule.d > present * rule.n && (!rule.yesMoreThanNo || y > counts.no);
  const head = `贊成 ${counts.yes}、反對 ${counts.no}、棄權 ${counts.abstain}（出席 ${present}）`;
  const done = (passed: boolean, why = ''): Evaluation => ({ kind: passed ? 'passed' : 'failed', text: `${head}，${passed ? '通過' : '不通過'}${why ? `：${why}` : ''}`, counts });
  if (counts.yes === counts.no && counts.yes > 0) {
    if (v.chairCast === 'yes') return { evaluation: enough(counts.yes + 1) ? done(true, '可否同數，主席加入可方') : done(false, '可否同數，主席加入可方後仍未達門檻'), warnings };
    if (v.chairCast === 'no') return { evaluation: done(false, '可否同數，主席不加入可方'), warnings };
    return { evaluation: { kind: 'chair', text: `${head}，可否同數，取決於主席` }, warnings };
  }
  if (counts.yes === counts.no + 1 && v.chairCast === 'no' && enough(counts.yes)) return { evaluation: done(false, '可否相差一票，主席參加少數方面使成同數而否決'), warnings };
  return { evaluation: enough(counts.yes) ? done(true) : done(false, `未達門檻（${ruleText(rule)}）`), warnings };
}

export const ruleText = (r: { n: number; d: number; yesMoreThanNo: boolean }) => `出席${r.n * 2 === r.d ? '過半數' : `過${chineseNumber(r.d)}分之${chineseNumber(r.n)}`}同意${r.yesMoreThanNo ? '，且同意多於不同意' : ''}`;

/** 寫進決議的文字，例：本案照案通過（二讀），經舉手表決，出席 20 人，贊成 12 人、反對 5 人、棄權 3 人，通過。 */
export function resultText(v: Vote, outcome: 'passed' | 'failed', counts: Counts, item?: Pick<AgendaItem, 'reading'>, override?: string): string {
  const q = v.question.trim();
  if (v.method === 'consent') return `${q ? `${q}，` : ''}無異議通過。`;
  const method = VOTE_METHODS.find((m) => m.id === v.method)!.name.replace(/（.*）/, '');
  const reading = item?.reading && !q.includes(item.reading) ? `（${item.reading}）` : '';
  return `${q}${reading}，經${method}，出席 ${v.eligible.length} 人，贊成 ${counts.yes} 人、反對 ${counts.no} 人、棄權 ${counts.abstain} 人，${outcome === 'passed' ? '通過' : '不通過'}${override ? `（${override}）` : ''}。`;
}

/** 最後的結果：有更正時以最後一次更正為準 */
export const finalResult = (v: Vote): VoteResult | undefined => v.corrections.at(-1)?.result ?? v.result;

/** 已宣告的議案（給人事同意、法案讀會手動帶入用；使用者決定所有議案都列，不只人事案） */
export interface DeclaredItem {
  sittingId: string;
  itemId: string;
  voteId: string;
  where: string;
  title: string;
  kind: ItemKind;
  reading: Reading;
  billId?: string;
  date: string;
  result: VoteResult;
}

export function declaredItems(settings: CouncilSettings, sittings: Sitting[]): DeclaredItem[] {
  return sittings
    .filter((s) => !s.practice && s.status !== 'cancelled')
    .flatMap((s) =>
      orderedItems(s).flatMap((item) =>
        item.votes
          .filter((v) => v.status === 'declared' && finalResult(v))
          .map((v) => ({
            sittingId: s.id,
            itemId: item.id,
            voteId: v.id,
            where: `${sittingName(settings, s)}${itemLabel(s, item)}`,
            title: item.title,
            kind: item.kind,
            reading: item.reading,
            ...(item.billId ? { billId: item.billId } : {}),
            date: s.date,
            result: finalResult(v)!,
          })),
      ),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
}
