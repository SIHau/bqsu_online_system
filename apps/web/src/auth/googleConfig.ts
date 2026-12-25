import type { GoogleConfig } from '@bqsu/core';

/**
 * Google 登入設定只有一個來源：部署時的 Actions Variables GOOGLE_CLIENT_ID、GOOGLE_HOSTED_DOMAIN，
 * 建置時以 VITE_GOOGLE_CLIENT_ID、VITE_GOOGLE_HOSTED_DOMAIN 帶入；伺服器用同一組值。
 * 驗證在伺服器（/api/auth/login）；機關帳號（學校網域以外）由伺服器依帳本認得。
 */
export function parseGoogleConfig(clientId: string | undefined, domains: string | undefined): GoogleConfig | undefined {
  const id = clientId?.trim();
  if (!id) return undefined;
  const hostedDomains = (domains ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return { clientIds: [id], hostedDomains };
}

export const deploymentGoogleConfig = (): GoogleConfig | undefined =>
  parseGoogleConfig(import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined, import.meta.env.VITE_GOOGLE_HOSTED_DOMAIN as string | undefined);
