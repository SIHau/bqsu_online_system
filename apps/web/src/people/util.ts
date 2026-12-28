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

/** 現任（含看守、還沒就職的），加上議事名冊帶進來的人（已經有任期的不重複列） */
export function currentTenures(gov: GovView): TenureView[] {
  const list = (gov.personnel?.tenures ?? []).filter((x) => x.current);
  const roster = Object.entries(gov.personnel?.rosters ?? {}).flatMap(([organ, r]) =>
    r.members
      .filter((m) => !list.some((x) => x.office === r.office && !!m.email && x.email === m.email))
      .map((m, i): TenureView => ({ id: `roster:${organ}:${m.email ?? i}`, office: r.office, ...(m.email ? { email: m.email } : {}), ...(m.name ? { name: m.name } : {}), from: r.at, current: true, roster: true })),
  );
  return [...list, ...roster];
}

/** 不重複的人數：同一個 email 只算一次（機關帳號沒有任期，本來就不在裡面） */
export const peopleCount = (xs: TenureView[]) => new Set(xs.map((x) => x.email ?? `#${x.id}`)).size;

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
