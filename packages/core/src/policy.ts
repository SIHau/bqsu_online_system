import { canonicalize } from './jcs';
import { sha256Id, utf8ToBytes } from './encoding';
import { PROTOCOL_VERSION } from './event';
import type { GoogleConfig } from './identity';

/**
 * Governance Policy：把章程與組織法裡「機械性」的部分寫成資料。
 * 只描述哪些事件組合會讓職位生效或失效、每個職位能做哪些公文動作；
 * 「是否重大」「有無正當理由」這類判斷不寫進來，而是由有權者簽署一筆事件（例：議長宣告表決結果）。
 */

/**
 * 職位可以勾選的權限（只列平台上已經有的功能）：
 * - doc.send 以機關名義發文、撤回、結案；doc.receive 收文、分派、處理、回覆、退文
 * - meeting.convene 建立會議、主持；meeting.vote 出席並表決；meeting.attend 列席（不表決）
 * - election.run 舉辦選舉
 * - personnel.manage 任免任何職位（不受各職位「由誰任命」的限制）
 * - office.manage 啟用後新增、修改、裁撤職位與權限
 * - notice.publish 以機關名義發布公告；site.edit 編輯網站的說明頁；law.manage 維護法規資料庫
 * - petition.handle 受理並答覆送到本機關的學生陳情
 * - bill.propose 提出、連署法案；law.promulgate 公布通過的法案（法規資料庫跟著更新）
 * - store.manage 新增、修改、下架特約商店
 * - case.manage 評議案件的收案、分案、通知、排定言詞辯論、公告裁判；case.judge 評議委員表示受理與否、對主文同意與否
 */
export const POWERS = [
  'doc.send',
  'doc.receive',
  'meeting.convene',
  'meeting.vote',
  'meeting.attend',
  'election.run',
  'personnel.manage',
  'office.manage',
  'notice.publish',
  'site.edit',
  'law.manage',
  'petition.handle',
  'bill.propose',
  'law.promulgate',
  'case.manage',
  'case.judge',
  'store.manage',
] as const;
export type Power = (typeof POWERS)[number];

export const POWER_LABELS: Record<Power, string> = {
  'doc.send': '發文',
  'doc.receive': '收文',
  'meeting.convene': '建立會議',
  'meeting.vote': '表決',
  'meeting.attend': '列席',
  'election.run': '舉辦選舉',
  'personnel.manage': '管理任免',
  'office.manage': '增刪職務',
  'notice.publish': '發布公告',
  'site.edit': '編輯網站內容',
  'law.manage': '維護法規',
  'petition.handle': '處理陳情',
  'bill.propose': '提案',
  'law.promulgate': '公布法規',
  'case.manage': '案件管理',
  'case.judge': '審理案件',
  'store.manage': '管理特約商店',
};

/** 可以設定「需首長背書」的更動：personnel 任免、office 職務與權限 */
export const ENDORSE_KINDS = ['personnel', 'office'] as const;
export type EndorseKind = (typeof ENDORSE_KINDS)[number];
export const ENDORSE_LABELS: Record<EndorseKind, string> = { personnel: '任免', office: '職務更動' };

/**
 * 用途標記：其他模組問「這個角色現在是誰」時用的標記，以機關為範圍（例：學生議會的「主席」是議長）。
 * 議事、選舉不再寫死職位代碼（council/speaker），改成問「學生議會裡標了主席的職位」。
 */
export const OFFICE_TAGS = ['member', 'chair', 'vice-chair', 'secretary'] as const;
export type OfficeTag = (typeof OFFICE_TAGS)[number];
export const OFFICE_TAG_LABELS: Record<OfficeTag, string> = {
  member: '成員（例：議員、委員）',
  chair: '主席（例：議長、會長、主任委員）',
  'vice-chair': '副主席',
  secretary: '秘書長',
};

export interface Organ {
  /** 例：council */
  id: string;
  /** 公文上的機關名稱，例：學生議會；manifest 的 from / to 以這個名稱對應 */
  name: string;
  /** 依據條文，例：組織章程第三十四條 */
  basis?: string;
  /** 啟用後改名前用過的名稱，依時間排序；until 是改名的時間，舊公文上的舊名稱仍算同一個機關 */
  formerNames?: { name: string; until: string }[];
}

export interface Office {
  /** <機關 id>/<職位>，例：council/speaker */
  id: string;
  organ: string;
  name: string;
  /** 席次；省略表示不限 */
  seats?: number;
  /** 機關首長：啟用名單上的首長都要確認，啟用才生效 */
  head?: boolean;
  powers: Power[];
  /** 任期屆滿但繼任者尚未生效時，保留的權限（看守） */
  caretakerPowers?: Power[];
  /** 誰可以任命或公告當選（職位 id） */
  appointBy: string[];
  /** 任命後還需要誰簽署同意（職位 id）；省略表示任命即生效 */
  consentBy?: string[];
  /** 同意事件代表的程序，例：學生議會大會同意 */
  consentLabel?: string;
  /** 誰可以免職（職位 id） */
  dismissBy?: string[];
  /** 任命時必須寫明任期屆滿日 */
  termRequired?: boolean;
  basis?: string;
  /** 測試人員：Policy 的測試階段內，可以行使所有職位的權限 */
  tester?: boolean;
  /** 擔任這個職位的人做這些更動時，要所屬機關首長背書才生效 */
  endorse?: EndorseKind[];
  /** 啟用後裁撤的時間（保留定義，舊紀錄才查得到） */
  abolished?: string;
  /**
   * 機關帳號：機關自己的 Google 帳號 email（例：學生議會的 Gmail）。填了這個欄位，職位不用任命，
   * 誰用這個帳號登入誰就擔任；可以不是學校網域的帳號。
   */
  account?: string;
  /** 用途標記（見 OFFICE_TAGS） */
  tags?: OfficeTag[];
  /** 名冊公開：沒登入也看得到現任者的名字（使用者 2026-12-28：名冊預設要登入，選擇性公開部分職位） */
  public?: boolean;
}

export interface Policy {
  v: number;
  type: 'studentgov.policy';
  /** 例：新北市立板橋高級中學學生聯合自治會 */
  name: string;
  /** 例：2026-10 */
  version: string;
  /** 依據的法規與版本說明 */
  basis: string[];
  organs: Organ[];
  offices: Office[];
  /** 學校帳號登入設定；沒有設定時只接受 person:local: 身分 */
  identity?: { google?: GoogleConfig };
  /** 測試階段：until 之前，測試人員擁有所有職位的權限；之後測試人員自動失去權限 */
  testing?: { until: string };
  /** 測試階段結束後，停用要這些職位的現任者都同意（使用者 2026-12-28：議長與學生會長，可以自訂）；沒設定就不能停用 */
  resetBy?: string[];
}

/** 機關帳號的 email：一律小寫 */
export const isAccountEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s === s.toLowerCase();

/** Policy 裡現行的機關帳號 email */
export const accountEmails = (p: Policy) => p.offices.filter((o) => o.account && !o.abolished).map((o) => o.account!);

/** policy:sha256:… */
export function policyId(p: Policy): string {
  return `policy:${sha256Id(utf8ToBytes(canonicalize(p)))}`;
}

/** 檢查 Policy 本身是否自洽（職位指向存在的機關與職位、id 不重複） */
export function policyProblems(p: Policy): string[] {
  const problems: string[] = [];
  if (p.v !== PROTOCOL_VERSION || p.type !== 'studentgov.policy') problems.push('不是 v1 的 Governance Policy');
  const organs = new Set<string>();
  const organNames = new Set<string>();
  for (const o of p.organs ?? []) {
    if (organs.has(o.id)) problems.push(`機關 id 重複：${o.id}`);
    organs.add(o.id);
    if (!o.name?.trim()) problems.push(`機關 ${o.id}：名稱不能空白`);
    else if (organNames.has(o.name.trim())) problems.push(`機關名稱重複：${o.name}`);
    organNames.add(o.name?.trim());
  }
  const offices = new Set((p.offices ?? []).map((o) => o.id));
  if (offices.size !== (p.offices ?? []).length) problems.push('職位 id 重複');
  for (const o of p.offices ?? []) {
    if (!organs.has(o.organ)) problems.push(`${o.name}：機關 ${o.organ} 不存在`);
    if (!o.id.startsWith(`${o.organ}/`)) problems.push(`${o.name}：職位 id 必須以機關 id 開頭`);
    for (const ref of [...o.appointBy, ...(o.consentBy ?? []), ...(o.dismissBy ?? [])])
      if (!offices.has(ref)) problems.push(`${o.name}：引用了不存在的職位 ${ref}`);
    for (const pw of [...o.powers, ...(o.caretakerPowers ?? [])])
      if (!(POWERS as readonly string[]).includes(pw)) problems.push(`${o.name}：未知的權限 ${pw}`);
    for (const k of o.endorse ?? []) if (!(ENDORSE_KINDS as readonly string[]).includes(k)) problems.push(`${o.name}：未知的背書項目 ${k}`);
    for (const t of o.tags ?? []) if (!(OFFICE_TAGS as readonly string[]).includes(t)) problems.push(`${o.name}：未知的用途標記 ${t}`);
    if (o.tester && !p.testing) problems.push(`${o.name}：只有設定了測試階段的 Policy 才能有測試人員`);
    if (o.account !== undefined) {
      if (!isAccountEmail(o.account)) problems.push(`${o.name}：機關帳號的 email 格式不正確`);
      if (o.head || o.tester) problems.push(`${o.name}：機關帳號不能是首長或測試人員`);
      if (p.offices.some((x) => x !== o && !x.abolished && x.account === o.account)) problems.push(`${o.name}：機關帳號 ${o.account} 重複`);
    }
  }
  for (const id of p.resetBy ?? []) {
    const o = (p.offices ?? []).find((x) => x.id === id);
    if (!o) problems.push(`停用的同意者引用了不存在的職位 ${id}`);
    else if (o.account || o.tester) problems.push(`${o.name}：機關帳號與測試人員不能當停用的同意者`);
  }
  if (p.testing && Number.isNaN(Date.parse(p.testing.until))) problems.push('測試階段的結束時間格式不正確');
  return problems;
}

export const officeOf = (p: Policy, id: string) => p.offices.find((o) => o.id === id);
export const organOf = (p: Policy, id: string) => p.organs.find((o) => o.id === id);
export const organByName = (p: Policy, name: string) => p.organs.find((o) => o.name === name.trim());

/** 機關改名時，名稱含舊機關名的職位（學生會會長）跟著改名 */
export const renameOrganOffices = (offices: Office[], organ: string, from: string, to: string): Office[] =>
  from === to || !from ? offices : offices.map((o) => (o.organ === organ && o.name.startsWith(from) ? { ...o, name: to + o.name.slice(from.length) } : o));

/**
 * 機關在 at 當時或之前用過的所有名稱（不給 at 就是全部）。改名前發出的公文寫的是舊名稱，
 * 改名後收文、辦理時仍要認得是同一個機關。
 */
export function organNames(o: Organ, at?: string): string[] {
  const t = at === undefined ? Infinity : Date.parse(at);
  const names: string[] = [];
  let start = -Infinity;
  for (const f of o.formerNames ?? []) {
    if (start <= t) names.push(f.name);
    start = Date.parse(f.until);
  }
  if (start <= t) names.push(o.name);
  return names;
}

/**
 * 公文上的發文、受文者對應到哪個機關：code 是 organ:<機關 id> 或 office:<職位 id> 時以代碼為準
 * （機關改名也對得上），沒有代碼時以機關在 at 當時或之前用過的名稱比對。
 */
export function partyOrgan(p: Policy, party: { name: string; code?: string }, at?: string): Organ | undefined {
  if (party.code?.startsWith('organ:')) return organOf(p, party.code.slice('organ:'.length));
  if (party.code?.startsWith('office:')) {
    const o = officeOf(p, party.code.slice('office:'.length));
    return o && organOf(p, o.organ);
  }
  return p.organs.find((o) => organNames(o, at).includes(party.name.trim()));
}

/** 發文、受文者的代碼 */
export const organCode = (id: string) => `organ:${id}`;
export const officeCode = (id: string) => `office:${id}`;

/**
 * 依名稱找出要寫進公文的發文、受文者：機關名稱 → organ:…；完整職位名稱（學生會會長）→ office:…；
 * 都對不上時只留名稱（帳本以外的對象，例：學務處）。
 */
export function partyFor(p: Policy, name: string): { name: string; code?: string } {
  const n = name.trim();
  const organ = p.organs.find((o) => o.name === n);
  if (organ) return { name: n, code: organCode(organ.id) };
  const office = activeOffices(p).find((o) => officeLabel(p, o.id) === n);
  return office ? { name: n, code: officeCode(office.id) } : { name: n };
}

/** asRole 的寫法：office:<職位 id> */
export const roleRef = (officeId: string) => `office:${officeId}`;
export const officeFromRole = (asRole: string | undefined) => (asRole?.startsWith('office:') ? asRole.slice('office:'.length) : undefined);

/** 完整職位名稱：學生議會 + 秘書長 → 學生議會秘書長；名稱已含機關名（學生會會長）時不重複 */
export function officeLabel(p: Policy, id: string): string {
  const o = officeOf(p, id);
  const organ = o && organOf(p, o.organ);
  if (!o) return id;
  return organ && !o.name.startsWith(organ.name) ? `${organ.name}${o.name}` : o.name;
}

export const TESTER_OFFICE = 'testing/tester';

/**
 * 加上測試階段與「測試人員」身分組：until 之前，測試人員可以行使所有職位的權限（任命、同意、免職、以任何職位收發文）。
 * 測試人員由各機關首長或其他測試人員任命、免職。測試階段寫在 Policy 裡，時間一到自動失效，不需要任何人簽署。
 */
export function withTesting(p: Policy, until: string): Policy {
  if (p.offices.some((o) => o.tester)) return { ...p, testing: { until } };
  const heads = p.offices.filter((o) => o.head).map((o) => o.id);
  return {
    ...p,
    testing: { until },
    organs: [...p.organs, { id: 'testing', name: '測試人員', basis: '測試階段' }],
    offices: [
      ...p.offices,
      { id: TESTER_OFFICE, organ: 'testing', name: '測試人員', tester: true, powers: [...POWERS], appointBy: [...heads, TESTER_OFFICE], dismissBy: [...heads, TESTER_OFFICE] },
    ],
  };
}

export const ADMIN_OFFICE = 'admin/admin';

/**
 * 加上「管理員」：擁有所有權限，但任免與職務更動要機關首長背書（危及自治的事不能一個人決定）。
 * 日常要做哪些事可以在職位設定裡再調整，也可以把它當成一般幹部。
 */
export function withAdmin(p: Policy): Policy {
  if (officeOf(p, ADMIN_OFFICE)) return p;
  const heads = p.offices.filter((o) => o.head).map((o) => o.id);
  return {
    ...p,
    organs: [...p.organs, { id: 'admin', name: '中央管理' }],
    offices: [
      ...p.offices,
      { id: ADMIN_OFFICE, organ: 'admin', name: '管理員', powers: [...POWERS], endorse: [...ENDORSE_KINDS], appointBy: heads, dismissBy: heads },
    ],
  };
}

/** 現行（沒有裁撤）的職位 */
export const activeOffices = (p: Policy) => p.offices.filter((o) => !o.abolished);

/** 某個機關裡標了這個用途的現行職位 */
export const officesTagged = (p: Policy, organ: string, tag: OfficeTag) => activeOffices(p).filter((o) => o.organ === organ && o.tags?.includes(tag));
