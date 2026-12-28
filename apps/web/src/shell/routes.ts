import type { Access } from '../access/access';

/**
 * 全站唯一的路由表。每個系統在這裡登記一次：網址、選單名稱、誰看得到、要不要等「開放功能」打開；
 * 電腦版頁首與手機下方選單都從這張表產生。之後搬過來的系統（公告、陳情、法規、公文、議事、選舉……）各加一筆。
 *
 * 網址是一般路徑（例：/announcements/12），不用 #。伺服器對不是 /api/ 的網址都回同一個網頁。
 */

export type Audience = 'public' | 'member' | 'staff';

export interface RouteDef {
  id: string;
  /** 網址第一段，例：account → /account、/account/…；首頁是空字串 */
  path: string;
  title: string;
  /** 放進選單的頁面；不放選單的（例：我的帳號從頭像進入）留空 */
  /** short：手機下方選單用的短名稱；hint：「更多」面板裡的說明 */
  nav?: { label: string; icon: string; short?: string; hint?: string };
  /** public：不用登入；member：要登入；staff：幹部、測試人員、管理員 */
  audience: Audience;
  /** 要等「開放功能」打開的系統，填功能代號；沒打開前只有測試人員、管理員看得到 */
  feature?: string;
  /** bare：投票、投影這類頁面不顯示選單 */
  chrome?: 'full' | 'bare';
}

export const ROUTES: RouteDef[] = [
  { id: 'home', path: '', title: '首頁', nav: { label: '首頁', icon: 'home', hint: '待辦與各系統現況' }, audience: 'public' },
  { id: 'people', path: 'people', title: '人事', nav: { label: '人事', icon: 'people', hint: '名冊、任免、機關與職位、人事紀錄' }, audience: 'public', feature: 'people' },
  { id: 'council', path: 'council', title: '議事', nav: { label: '議事', icon: 'council', hint: '議員名單、會議與表決' }, audience: 'public', feature: 'council' },
  { id: 'admin', path: 'admin', title: '中央管理', nav: { label: '中央管理', icon: 'admin', hint: '系統狀態、啟用、登入名單、網站設定、備份' }, audience: 'staff' },
  { id: 'account', path: 'account', title: '我的帳號', audience: 'member' },
  { id: 'vote', path: 'vote', title: '手機投票', audience: 'public', feature: 'council', chrome: 'bare' },
  { id: 'screen', path: 'screen', title: '投影畫面', audience: 'public', feature: 'council', chrome: 'bare' },
];

/** 主選單的預設（使用者沒自訂時）：首頁、公告、陳情、法規查詢；還沒搬過來的系統會自動略過 */
export const DEFAULT_MAIN_NAV = ['home', 'notices', 'petitions', 'laws'];
/** 手機下方選單最多放 4 個，其餘放「更多」 */
export const MAX_MAIN_NAV = 4;

export const hrefOf = (route: Pick<RouteDef, 'path'>, rest: string[] = []) => `/${[route.path, ...rest.map(encodeURIComponent)].filter(Boolean).join('/')}`;

export interface Match {
  route: RouteDef | null;
  /** 網址其餘的段落，例：/vote/AB12 → ['AB12'] */
  rest: string[];
}

export function matchRoute(pathname: string, routes: RouteDef[] = ROUTES): Match {
  const parts = pathname
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  if (!parts.length) return { route: routes.find((r) => r.path === '') ?? null, rest: [] };
  return { route: routes.find((r) => r.path && r.path === parts[0]) ?? null, rest: parts.slice(1) };
}

/** hidden：還沒開放的功能，對一般人當作沒有這一頁 */
export type PageGate = 'ok' | 'login' | 'forbidden' | 'hidden';

/** 這一頁現在能不能看；open 是「開放功能」打開的功能代號 */
export function gateOf(route: RouteDef, access: Access, open: readonly string[]): PageGate {
  if (route.feature && !open.includes(route.feature) && !access.tester) return 'hidden';
  if (route.audience !== 'public' && !access.account) return 'login';
  if (route.audience === 'staff' && !access.staff) return 'forbidden';
  return 'ok';
}

export interface NavItem {
  id: string;
  label: string;
  short: string;
  hint?: string;
  icon: string;
  href: string;
  place: 'main' | 'more';
  /** 還沒開放、只有測試人員看得到 */
  testing: boolean;
  current: boolean;
}

/**
 * 選單：看不到的系統不出現（幹部頁對一般同學、沒開放的功能對測試人員以外的人）。
 * main 是使用者自訂的主選單順序（沒自訂用預設），最多 4 個；其餘依路由表順序放「更多」。
 */
export function navItems(
  access: Access,
  open: readonly string[],
  currentId: string | undefined,
  main: readonly string[] = DEFAULT_MAIN_NAV,
  routes: RouteDef[] = ROUTES,
): NavItem[] {
  const visible = routes.filter((r) => r.nav && gateOf(r, access, open) !== 'hidden' && (r.audience !== 'staff' || access.staff));
  const mainIds = main.filter((id) => visible.some((r) => r.id === id)).slice(0, MAX_MAIN_NAV);
  const ordered = [...mainIds.map((id) => visible.find((r) => r.id === id)!), ...visible.filter((r) => !mainIds.includes(r.id))];
  return ordered.map((r) => ({
    id: r.id,
    label: r.nav!.label,
    short: r.nav!.short ?? r.nav!.label,
    hint: r.nav!.hint,
    icon: r.nav!.icon,
    href: hrefOf(r),
    place: mainIds.includes(r.id) ? 'main' : 'more',
    testing: !!r.feature && !open.includes(r.feature),
    current: r.id === currentId,
  }));
}

/** 可以放進主選單的頁面（自訂選單時列出來給使用者挑） */
export const navChoices = (access: Access, open: readonly string[], routes: RouteDef[] = ROUTES) =>
  navItems(access, open, undefined, [], routes).map(({ id, label }) => ({ id, label }));
