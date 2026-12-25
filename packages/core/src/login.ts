import { deviceKeyNonce, googleActor, readIdToken, verifyGoogleBinding } from './identity';
import type { GoogleClaims, GoogleConfig, IdentityTrust } from './identity';

/**
 * 全站唯一的學校 Google 登入流程（OIDC implicit，response_type=id_token）。
 *
 * 平台、議員手機投票、選舉投票與參選登記都用同一個流程：
 * - 身分只看學校 Google 帳號：伺服器用 verifyLogin 驗過 id_token 後發登入憑證；
 * - nonce 是這台裝置鑰的 hash，id_token 被別台裝置撿到也換不到憑證，伺服器也因此知道是哪台裝置登入；
 * - state 帶著「登入完回到哪一頁、用哪種帳號」；Google 一律交回網站根目錄（只要登記一個轉址網址），再換回原本那一頁。
 */

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

/** member：學校網域帳號（帶 hd 提示）；organ：機關帳號（例：學生議會的 Gmail），不帶 hd */
export type LoginPurpose = 'member' | 'organ';

/** 發起登入時存在這個分頁的資料；Google 交回 id_token 時網址的 # 會被蓋掉，靠它回到原本的頁面 */
export interface LoginRequest {
  state: string;
  /** 登入前的頁面路徑，例：/vote/AB12 */
  returnTo: string;
  purpose: LoginPurpose;
}

export function authorizeUrl(
  config: GoogleConfig,
  redirectUri: string,
  request: LoginRequest,
  deviceKeyId: string,
  loginHint?: string,
): string {
  if (!config.clientIds.length) throw new Error('還沒設定 Google 登入');
  const params = new URLSearchParams({
    client_id: config.clientIds[0],
    redirect_uri: redirectUri,
    response_type: 'id_token',
    scope: 'openid email profile',
    nonce: deviceKeyNonce(deviceKeyId),
    state: request.state,
    prompt: 'select_account',
  });
  if (request.purpose === 'member' && config.hostedDomains.length === 1) params.set('hd', config.hostedDomains[0]);
  if (loginHint) params.set('login_hint', loginHint);
  return `${GOOGLE_AUTH_URL}?${params}`;
}

export type LoginCallback =
  | { kind: 'none' }
  | { kind: 'error'; message: string; returnTo: string }
  | { kind: 'token'; idToken: string; returnTo: string; purpose: LoginPurpose };

/** 站內路徑：/ 開頭、不是 // 或 /\（那會變成別的網站），不含 # */
export const isSitePath = (p: string) => /^\/(?![/\\])[^#]*$/.test(p);

/** 不是登入回來的網址，回傳 none；returnTo 只接受站內路徑，避免被導到別的網站。Google 把結果放在網址的 # 交回 */
export function readLoginCallback(hash: string, saved: LoginRequest | null): LoginCallback {
  if (!/[#&](id_token|error)=/.test(hash.startsWith('#') ? hash : `#${hash}`)) return { kind: 'none' };
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const returnTo = saved && isSitePath(saved.returnTo) && !saved.returnTo.includes('id_token=') ? saved.returnTo : '/';
  const error = params.get('error');
  if (error) return { kind: 'error', message: error === 'access_denied' ? '已取消登入' : `Google 登入失敗（${error}）`, returnTo };
  if (!saved || !saved.state || params.get('state') !== saved.state) return { kind: 'error', message: '登入狀態不符，請重新登入', returnTo };
  const idToken = params.get('id_token');
  if (!idToken) return { kind: 'error', message: 'Google 沒有交回登入資料，請重新登入', returnTo };
  return { kind: 'token', idToken, returnTo, purpose: saved.purpose };
}

export interface LoginAccount extends GoogleClaims {
  /** person:google:<sub> */
  actor: string;
  idToken: string;
  /** id_token 到期時間（毫秒） */
  expiresAt: number;
}

/** Google 的 id_token 一小時內有效；多留五分鐘時鐘誤差 */
const CLOCK_SKEW_MS = 5 * 60_000;

/**
 * 驗證一次登入：Google 簽章、簽發者、本站用戶端、nonce 綁這把裝置鑰、學校網域或登記的機關帳號、還沒過期。
 * 伺服器換發登入憑證時用它。
 */
export function verifyLogin(
  idToken: string,
  deviceKeyId: string,
  config: GoogleConfig | undefined,
  trust: IdentityTrust | undefined,
  nowMs: number,
): { ok: true; account: LoginAccount } | { ok: false; problem: string; unknownKey?: boolean } {
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    ({ header, claims } = readIdToken(idToken));
  } catch {
    return { ok: false, problem: '登入資料格式不正確，請重新登入' };
  }
  // 不認得的金鑰：呼叫端可以向 Google 重新取得公鑰後再試一次
  if (!trust?.googleKeys.some((k) => k.kid === header.kid)) return { ok: false, problem: '無法確認 Google 簽章，請重新登入', unknownKey: true };
  const r = verifyGoogleBinding(idToken, deviceKeyId, config, trust);
  if (!r.ok) return { ok: false, problem: r.problem };
  const exp = claims.exp;
  if (typeof exp !== 'number' || exp * 1000 + CLOCK_SKEW_MS < nowMs) return { ok: false, problem: '登入已過期，請重新登入' };
  return { ok: true, account: { ...r.claims, actor: googleActor(r.claims.sub), idToken, expiresAt: exp * 1000 } };
}
