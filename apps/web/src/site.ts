import { DEFAULT_SITE_TITLE } from '@bqsu/core';
import type { SiteSettings } from '@bqsu/core';

/** 部署設定的網站標題（Actions Variable SITE_TITLE，建置時帶成 VITE_SITE_TITLE）；中央管理的網站設定有填時以那個為準 */
export const SITE_TITLE = (import.meta.env.VITE_SITE_TITLE as string | undefined)?.trim() || DEFAULT_SITE_TITLE;

export interface SiteInfo {
  settings: SiteSettings;
  features: Array<{ id: string; label: string; hint: string }>;
  /** 部署的版本 */
  version: { sha?: string; at?: string };
}

/** 網站設定（GET /api/site，不用登入）。問不到時回 undefined：標題用部署設定的、開放功能當作全關 */
export async function fetchSite(fetchFn: typeof fetch = fetch): Promise<SiteInfo | undefined> {
  try {
    const res = await fetchFn('/api/site');
    return res.ok ? ((await res.json()) as SiteInfo) : undefined;
  } catch {
    return undefined;
  }
}

export const siteTitle = (site: SiteInfo | undefined) => site?.settings.title || SITE_TITLE;
