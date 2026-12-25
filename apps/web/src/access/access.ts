import type { Power } from '@bqsu/core';
import type { AccountInfo } from '../auth';

/**
 * 「我是誰、我有哪些權限」：外殼載入一次，各頁用同一份（useAccess）。
 * 權限只有一個判斷函式 can()。職位由伺服器依治理帳本算好交給網頁（整理治理帳本那一輪接上）；
 * 伺服器收到修改時用同一套規則重算，網頁的判斷只決定畫面上顯示什麼。
 */

/** 五種身分：所有人（沒登入）、會員、幹部（有職位）、測試人員、管理員 */
export type Standing = 'public' | 'member' | 'staff' | 'tester' | 'admin';

export const STANDING_LABELS: Record<Standing, string> = {
  public: '訪客',
  member: '會員',
  staff: '幹部',
  tester: '測試人員',
  admin: '管理員',
};

export interface MyOffice {
  id: string;
  /** 含機關名的完整名稱，例：學生議會秘書長 */
  label: string;
  organ: string;
  /** 任期已滿、繼任者還沒上任 */
  caretaker: boolean;
  until?: string;
  powers: Power[];
}

/** 伺服器依帳本算好的我的職位 */
export interface RolesSummary {
  /** 帳本已啟用（所有首長都已確認） */
  active: boolean;
  offices: MyOffice[];
  /** 測試階段內的測試人員：所有權限 */
  tester: boolean;
  /** 管理員：所有權限 */
  admin: boolean;
}

export interface Access {
  account?: AccountInfo;
  standing: Standing;
  active: boolean;
  offices: MyOffice[];
  /** 有沒有某項權限；organ 限定以哪個機關的名義 */
  can(power: Power, organ?: string): boolean;
  /** 幹部、測試人員、管理員：看得到中央管理 */
  staff: boolean;
  /** 測試人員、管理員：還沒開放的功能也能用 */
  tester: boolean;
}

export const PUBLIC_ACCESS: Access = { standing: 'public', active: false, offices: [], can: () => false, staff: false, tester: false };

export function accessOf(account: AccountInfo | undefined, roles: RolesSummary | undefined): Access {
  if (!account) return PUBLIC_ACCESS;
  // 還沒啟用時還沒有權限規則：登入的人都當作幹部與測試人員，才能進中央管理發起或確認啟用（網站正式開放前一定會先啟用）
  if (!roles?.active) return { account, standing: 'member', active: false, offices: [], can: () => true, staff: true, tester: true };
  const standing: Standing = roles.admin ? 'admin' : roles.tester ? 'tester' : roles.offices.length ? 'staff' : 'member';
  const all = roles.admin || roles.tester;
  const serving = roles.offices.filter((o) => !o.caretaker || o.powers.length);
  const can = (power: Power, organ?: string) => all || serving.some((o) => (!organ || o.organ === organ) && o.powers.includes(power));
  return { account, standing, active: true, offices: roles.offices, can, staff: standing !== 'member', tester: all };
}
