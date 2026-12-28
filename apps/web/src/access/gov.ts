import type { Roles } from '@bqsu/core';
import type { RolesSummary } from './access';

/**
 * 向伺服器問「我現在的職位」（GET /api/gov/me）。職位由伺服器依治理紀錄算好，網頁只拿來決定畫面上顯示什麼；
 * 伺服器收到修改時會再算一次。問不到（沒登入、離線）時回 undefined，外殼當作還沒啟用。
 */
export function rolesSummary(r: Roles): RolesSummary {
  return {
    active: r.active,
    tester: r.tester,
    admin: r.admin,
    offices: r.offices.map((o) => ({ id: o.office, label: o.label, organ: o.organ, caretaker: false, ...(o.until ? { until: o.until } : {}), powers: o.powers })),
  };
}

export async function fetchRoles(token: string, fetchFn: typeof fetch = fetch): Promise<RolesSummary | undefined> {
  try {
    const res = await fetchFn('/api/gov/me', { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { roles?: Roles };
    return body.roles ? rolesSummary(body.roles) : undefined;
  } catch {
    return undefined;
  }
}
