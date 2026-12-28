import { activeOffices } from '@bqsu/core';
import type { Office, Policy } from '@bqsu/core';
import type { GovView, TenureView } from '../admin/api';

export const DAY = 86_400_000;

/** 在任狀態：還沒就職、在任、看守 */
export type TenureState = 'future' | 'serving' | 'caretaker';

export function tenureState(x: TenureView, nowMs: number): TenureState {
  if (Date.parse(x.from) > nowMs) return 'future';
  if (x.until && Date.parse(x.until) <= nowMs) return 'caretaker';
  return 'serving';
}

/** 現任（含看守、還沒就職的） */
export const currentTenures = (gov: GovView) => (gov.personnel?.tenures ?? []).filter((x) => x.current);

/** 名冊上顯示的名字 */
export const nameOf = (x: { name?: string; email?: string }) => x.name || x.email || '（未填姓名）';

/** 要任命的職位（機關帳號、測試人員以外）的空缺數；不限席次的回 null */
export function vacancies(office: Office, tenures: TenureView[], nowMs: number): number | null {
  if (!office.seats) return null;
  const serving = tenures.filter((x) => x.office === office.id && tenureState(x, nowMs) !== 'caretaker').length;
  return Math.max(0, office.seats - serving);
}

/** 名冊要列的職位：現行、不是機關帳號 */
export const rosterOffices = (policy: Policy) => activeOffices(policy).filter((o) => !o.account);

/** yyyy-mm-dd（使用者時區）→ 當天結束的 ISO；空字串 → undefined */
export const dayEnd = (d: string) => (d ? new Date(`${d}T23:59:59`).toISOString() : undefined);
/** yyyy-mm-dd → 當天開始 */
export const dayStart = (d: string) => (d ? new Date(`${d}T00:00:00`).toISOString() : undefined);
