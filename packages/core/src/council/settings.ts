/**
 * 議事設定：每個能開會的機關一份（學生議會只是其中一個）。
 * 法定人數比例、表決門檻、委員會、黨團（含顏色）、名冊都放在這裡，由這個機關有「建立會議」權限的人改；
 * 程式裡只有板中的預設值，不寫死規則。
 */

/** 分數，例：二分之一 = { n: 1, d: 2 } */
export interface Ratio {
  n: number;
  d: number;
}

export type SittingKind = 'regular' | 'extraordinary' | 'committee';

export const SITTING_KIND_NAMES: Record<SittingKind, string> = {
  regular: '常務會議',
  extraordinary: '臨時會議',
  committee: '委員會會議',
};

export interface PassRule extends Ratio {
  /** 除了比例，還要同意多於不同意 */
  yesMoreThanNo: boolean;
  /** 畫面上顯示的依據 */
  basis: string;
}

export interface QuorumRule extends Ratio {
  basis: string;
}

export interface Committee {
  id: string;
  name: string;
  kind: 'standing' | 'special';
  /** 召集委員名額 */
  conveners: number;
  /** 召集委員的稱呼，例：政法委員會稱「主席」 */
  convenerTitle?: string;
}

export interface Party {
  id: string;
  /** 黨團或政團名稱 */
  name: string;
  /** 座位圖、名冊、投影畫面用的顏色（#rrggbb）；沒選時自動配色 */
  color?: string;
}

/** 名冊上的職務（委員會召委另外記在 convenes） */
export const COUNCIL_ROLES = [
  { id: 'speaker', name: '議長' },
  { id: 'deputy-speaker', name: '副議長' },
  { id: 'secretary-general', name: '秘書長' },
] as const;
export type CouncilRole = (typeof COUNCIL_ROLES)[number]['id'];

export interface CouncilMember {
  /** person:google:<sub> */
  person: string;
  name: string;
  /** 學校帳號 email；手機投票時用登入的帳號對上 */
  email?: string;
  /** 年級（從缺分年級顯示用），例：高一 */
  grade?: string;
  party?: string;
  committees: string[];
  /** 擔任召集委員的委員會 */
  convenes: string[];
  roles: CouncilRole[];
  /** 簽到簿次序，預設依學號 */
  order: number;
  /** manual：在名冊手動加的；personnel：從人事帶入（治理帳本搬過來後） */
  source: 'manual' | 'personnel';
}

export interface CouncilSettings {
  /** Policy 的機關 id，例：council */
  organ: string;
  /** 例：學生議會 */
  name: string;
  /** 屆次，例：第十五屆；之後從人事任期算 */
  term: string;
  /** 法定席次；分年級時另填 seatsByGrade */
  seats: number;
  seatsByGrade: Array<{ grade: string; seats: number }>;
  /** 新會議的預設時間 */
  defaultTime: string;
  quorum: Record<SittingKind, QuorumRule>;
  pass: { plenary: PassRule; committee: PassRule };
  committees: Committee[];
  parties: Party[];
  members: CouncilMember[];
  version: number;
  updatedAt: string;
}

/** 板中學生議會的預設（學生議會組織法、職權行使法、各委員會及處室組織法） */
export function banqiaoCouncil(now: string): CouncilSettings {
  return {
    organ: 'council',
    name: '學生議會',
    term: '',
    seats: 35,
    seatsByGrade: [],
    defaultTime: '12:10',
    quorum: {
      regular: { n: 1, d: 2, basis: '學生議會組織法第二十條：常務會議達全體議員二分之一即可開始表決' },
      extraordinary: { n: 1, d: 3, basis: '學生議會組織法第二十條：臨時會議達全體三分之一即可開始表決' },
      committee: { n: 1, d: 2, basis: '學生議會組織法第二十二條：委員會會議須達二分之一' },
    },
    pass: {
      plenary: { n: 1, d: 3, yesMoreThanNo: true, basis: '職權行使法第四條：出席議員過三分之一同意，且同意多於不同意；可否同數時取決於主席' },
      committee: { n: 1, d: 2, yesMoreThanNo: false, basis: '各委員會及處室組織法：出席委員過半數同意；可否同數時取決於主席' },
    },
    committees: [
      { id: 'rights', name: '權益與司法委員會', kind: 'standing', conveners: 2 },
      { id: 'finance', name: '財務委員會', kind: 'standing', conveners: 2 },
      { id: 'culture', name: '文務委員會', kind: 'standing', conveners: 2 },
      { id: 'charter', name: '修憲委員會', kind: 'special', conveners: 3 },
      { id: 'politics', name: '政法委員會', kind: 'special', conveners: 1, convenerTitle: '主席' },
    ],
    parties: [],
    members: [],
    version: 0,
    updatedAt: now,
  };
}

/** 其他機關（例：學生會、評議會）第一次開會時的預設：沒有委員會，過半數出席、過半數同意 */
export function defaultCouncil(organ: string, name: string, now: string): CouncilSettings {
  const half = { n: 1, d: 2, basis: '預設：過半數；請依法規在議事設定修改' };
  return {
    organ,
    name,
    term: '',
    seats: 0,
    seatsByGrade: [],
    defaultTime: '12:10',
    quorum: { regular: half, extraordinary: half, committee: half },
    pass: { plenary: { ...half, yesMoreThanNo: false }, committee: { ...half, yesMoreThanNo: false } },
    committees: [],
    parties: [],
    members: [],
    version: 0,
    updatedAt: now,
  };
}

/** 沒選顏色的黨團自動配色；無黨籍固定灰色 */
export const PARTY_PALETTE = ['#2a6fdb', '#d9480f', '#2b8a3e', '#ae3ec9', '#e8590c', '#1098ad', '#c2255c', '#5c940d'];
export const NO_PARTY_COLOR = '#adb5bd';

export function partyColor(settings: Pick<CouncilSettings, 'parties'>, partyId: string | undefined): string {
  if (!partyId) return NO_PARTY_COLOR;
  const i = settings.parties.findIndex((p) => p.id === partyId);
  if (i < 0) return NO_PARTY_COLOR;
  return settings.parties[i].color || PARTY_PALETTE[i % PARTY_PALETTE.length];
}

export const sortedMembers = (s: Pick<CouncilSettings, 'members'>) => [...s.members].sort((a, b) => a.order - b.order);

/** 從缺：總數與分年級 */
export function vacancies(s: Pick<CouncilSettings, 'seats' | 'seatsByGrade' | 'members'>): { total: number; byGrade: Array<{ grade: string; vacant: number }> } {
  const byGrade = s.seatsByGrade.map((g) => ({ grade: g.grade, vacant: Math.max(0, g.seats - s.members.filter((m) => m.grade === g.grade).length) }));
  const seats = s.seatsByGrade.length ? s.seatsByGrade.reduce((a, g) => a + g.seats, 0) : s.seats;
  return { total: Math.max(0, seats - s.members.length), byGrade };
}

/** 這位議員的職務標籤，例：議長、財務委員會召集委員 */
export function memberTitles(s: Pick<CouncilSettings, 'committees'>, m: Pick<CouncilMember, 'roles' | 'convenes'>): string[] {
  return [
    ...m.roles.map((r) => COUNCIL_ROLES.find((x) => x.id === r)?.name ?? r),
    ...m.convenes.map((id) => {
      const c = s.committees.find((x) => x.id === id);
      return c ? `${c.name}${c.convenerTitle ?? '召集委員'}` : id;
    }),
  ];
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : '');
const int = (v: unknown, min: number, max: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : null);
const ratio = (v: unknown): Ratio | null => {
  const r = v as Partial<Ratio> | null;
  const n = int(r?.n, 0, 100);
  const d = int(r?.d, 1, 100);
  return n === null || d === null || n > d ? null : { n, d };
};
const ids = (v: unknown, allowed: string[]) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && allowed.includes(x)))] : []);
const PERSON = /^person:[a-z]+:[A-Za-z0-9_.@-]{1,120}$/;
const EMAIL = /^[a-z0-9_.+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
/** 用學校帳號手動加入名冊、本人還沒登入過的議員，身分碼的開頭（後面接亂數，不放帳號，公開名冊才不會露出 email） */
export const ROSTER_PERSON = 'person:roster:';

/** 名冊上的這個人：身分碼相同，或用學校帳號加入、帳號相同 */
export function memberFor(s: Pick<CouncilSettings, 'members'>, account: { actor: string; email?: string }): CouncilMember | undefined {
  const email = account.email?.toLowerCase();
  return s.members.find((m) => m.person === account.actor) ?? (email ? s.members.find((m) => m.person.startsWith(ROSTER_PERSON) && m.email === email) : undefined);
}

/** 顯示用的姓名：還沒有姓名時不顯示帳號（開會名單與公開名冊不能露出 email） */
export const memberName = (m: Pick<CouncilMember, 'name'>) => m.name || '（等本人登入後補上姓名）';

/**
 * 檢查並整理送來的設定（伺服器與網頁共用）。名冊不檢查席次、委員會人數等法規條件（使用者決定只記錄不提醒），
 * 只擋格式錯誤與重複的人。organ、version、updatedAt 由伺服器決定，不從送來的資料取。
 */
export function cleanSettings(input: unknown, base: CouncilSettings): { ok: true; settings: CouncilSettings } | { ok: false; problem: string } {
  const x = input as Partial<CouncilSettings> | null;
  if (!x || typeof x !== 'object') return { ok: false, problem: '議事設定格式不正確' };
  const name = str(x.name, 40) || base.name;
  const seats = int(x.seats ?? base.seats, 0, 500);
  if (seats === null) return { ok: false, problem: '法定席次要是 0 到 500 的整數' };
  const seatsByGrade: CouncilSettings['seatsByGrade'] = [];
  for (const g of Array.isArray(x.seatsByGrade) ? x.seatsByGrade : []) {
    const grade = str(g?.grade, 20);
    const n = int(g?.seats, 0, 500);
    if (!grade || n === null) return { ok: false, problem: '分年級席次格式不正確' };
    seatsByGrade.push({ grade, seats: n });
  }
  const quorum = { ...base.quorum };
  for (const k of Object.keys(SITTING_KIND_NAMES) as SittingKind[]) {
    const q = x.quorum?.[k];
    if (q === undefined) continue;
    const r = ratio(q);
    if (!r) return { ok: false, problem: `${SITTING_KIND_NAMES[k]}的法定人數比例不正確` };
    quorum[k] = { ...r, basis: str(q.basis, 200) };
  }
  const pass = { ...base.pass };
  for (const k of ['plenary', 'committee'] as const) {
    const p = x.pass?.[k];
    if (p === undefined) continue;
    const r = ratio(p);
    if (!r) return { ok: false, problem: '表決門檻比例不正確' };
    pass[k] = { ...r, yesMoreThanNo: p.yesMoreThanNo === true, basis: str(p.basis, 200) };
  }
  const committees: Committee[] = [];
  for (const c of Array.isArray(x.committees) ? x.committees : base.committees) {
    const id = str(c?.id, 40);
    const cname = str(c?.name, 40);
    if (!id || !cname || committees.some((y) => y.id === id)) return { ok: false, problem: '委員會要有不重複的代號與名稱' };
    committees.push({ id, name: cname, kind: c.kind === 'special' ? 'special' : 'standing', conveners: int(c.conveners, 0, 20) ?? 1, ...(str(c.convenerTitle, 10) ? { convenerTitle: str(c.convenerTitle, 10) } : {}) });
  }
  const parties: Party[] = [];
  for (const p of Array.isArray(x.parties) ? x.parties : base.parties) {
    const id = str(p?.id, 40);
    const pname = str(p?.name, 40);
    if (!id || !pname || parties.some((y) => y.id === id)) return { ok: false, problem: '黨團要有不重複的代號與名稱' };
    if (p.color !== undefined && p.color !== '' && !HEX.test(String(p.color))) return { ok: false, problem: `${pname}的顏色格式不正確` };
    parties.push({ id, name: pname, ...(p.color ? { color: String(p.color).toLowerCase() } : {}) });
  }
  const committeeIds = committees.map((c) => c.id);
  const roleIds = COUNCIL_ROLES.map((r) => r.id as string);
  const members: CouncilMember[] = [];
  for (const m of Array.isArray(x.members) ? x.members : base.members) {
    const person = str(m?.person, 140);
    const mname = str(m?.name, 40);
    if (!PERSON.test(person)) return { ok: false, problem: `${mname || '議員'}的身分碼格式不正確` };
    if (members.some((y) => y.person === person)) return { ok: false, problem: `${mname || person}重複出現在名冊` };
    const committeesOf = ids(m.committees, committeeIds);
    // 還沒登入過的人用學校帳號加入名冊：身分碼是 person:roster:<亂數>，用 email 對上登入的帳號
    const placeholder = person.startsWith(ROSTER_PERSON);
    const email = str(m.email, 120).toLowerCase();
    if (placeholder && !EMAIL.test(email)) return { ok: false, problem: `${mname || '議員'}要填學校帳號（email）` };
    if (placeholder && members.some((y) => y.email === email)) return { ok: false, problem: `${email} 重複出現在名冊` };
    members.push({
      person,
      // 沒填姓名：用帳號登入時的 Google 名稱（本人第一次打開議事時由伺服器補上）
      name: mname || (placeholder ? '' : person.replace(/^person:[a-z]+:/, '').slice(0, 8)),
      ...(email ? { email } : {}),
      ...(str(m.grade, 20) ? { grade: str(m.grade, 20) } : {}),
      ...(typeof m.party === 'string' && parties.some((p) => p.id === m.party) ? { party: m.party } : {}),
      committees: committeesOf,
      convenes: ids(m.convenes, committeesOf),
      roles: ids(m.roles, roleIds) as CouncilRole[],
      order: int(m.order, 0, 10_000) ?? members.length + 1,
      source: m.source === 'personnel' ? 'personnel' : 'manual',
    });
  }
  return {
    ok: true,
    settings: {
      ...base,
      name,
      term: str(x.term ?? base.term, 20),
      seats,
      seatsByGrade,
      defaultTime: /^\d{1,2}:\d{2}$/.test(String(x.defaultTime ?? '')) ? String(x.defaultTime) : base.defaultTime,
      quorum,
      pass,
      committees,
      parties,
      members,
    },
  };
}

/** 公開版：拿掉 email */
export const publicSettings = (s: CouncilSettings): CouncilSettings => ({ ...s, members: s.members.map(({ email: _e, ...m }) => m) });

/**
 * 人事任命的議員帶進議事名冊（使用者 2026-12-28「反方向也做進去」）：人事裡擔任這個機關「成員」職位、
 * 名冊上還沒有的人，加進名冊（來源標「人事」）；人事那邊卸任的，從名冊拿掉。手動加的不動。沒有變動回 null。
 */
export function mergePersonnel(s: CouncilSettings, holders: Array<{ email: string; name?: string }>, newId: () => string): CouncilSettings | null {
  const emails = new Set(holders.map((h) => h.email.toLowerCase()));
  const kept = s.members.filter((m) => m.source !== 'personnel' || (!!m.email && emails.has(m.email)));
  const have = new Set(kept.map((m) => m.email?.toLowerCase()).filter(Boolean));
  let order = kept.reduce((n, m) => Math.max(n, m.order), 0);
  const added: CouncilMember[] = holders
    .filter((h) => !have.has(h.email.toLowerCase()))
    .map((h) => ({ person: `${ROSTER_PERSON}${newId()}`, name: h.name ?? '', email: h.email.toLowerCase(), committees: [], convenes: [], roles: [], order: ++order, source: 'personnel' }));
  // 人事改了姓名：名冊上來自人事、還沒填姓名的跟著補
  const named = kept.map((m) => {
    const h = m.source === 'personnel' && !m.name ? holders.find((x) => x.email.toLowerCase() === m.email) : undefined;
    return h?.name ? { ...m, name: h.name } : m;
  });
  if (!added.length && kept.length === s.members.length && named.every((m, i) => m === kept[i])) return null;
  return { ...s, members: [...named, ...added] };
}
