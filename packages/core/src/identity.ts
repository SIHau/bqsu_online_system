import { sha256 } from '@noble/hashes/sha2.js';
import { fromBase64Url, toBase64Url, utf8ToBytes } from './encoding';
import { verifyRs256 } from './rsa';
import type { RsaJwk } from './rsa';

/**
 * 學校帳號背書（Google）。
 *
 * 裝置第一次登入時，把「裝置公鑰的 hash」當作 OIDC 的 nonce 送給 Google。
 * Google 簽發的 id_token 內含帳號（sub）、學校網域（hd）與這個 nonce，
 * 等於 Google 替「這把裝置鑰屬於這個學校帳號」背書。token 被偷走也沒用：它只綁這一把鑰匙，而私鑰不離開裝置。
 * 背書是歷史證明，所以不檢查 exp；要檢查的是當時的簽章、發行者、用戶端、網域與 nonce。
 */

export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
export const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export interface GoogleConfig {
  /** 本平台在 Google Cloud 建立的 OAuth 用戶端 ID（id_token 的 aud） */
  clientIds: string[];
  /** 允許的學校 Google Workspace 網域（id_token 的 hd）；空陣列表示不限，只建議測試用 */
  hostedDomains: string[];
  /** 學校網域以外也接受的帳號 email（機關帳號，例：學生議會的 Gmail） */
  accounts?: string[];
}

/** 驗證者信任的 Google 簽章金鑰：自己從 Google 取得並保存的 JWKS（含已輪替掉的舊金鑰） */
export interface IdentityTrust {
  googleKeys: RsaJwk[];
}

export const NONCE_DOMAIN = 'studentgov/device-key/v1';

/** 放進 OIDC nonce 的值：base64url(SHA-256("studentgov/device-key/v1\n" + 裝置鑰 id)) */
export function deviceKeyNonce(keyId: string): string {
  return toBase64Url(sha256(utf8ToBytes(`${NONCE_DOMAIN}\n${keyId}`)));
}

export interface GoogleClaims {
  sub: string;
  email?: string;
  name?: string;
  hd?: string;
  iat?: number;
}

const decodeJson = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(part))) as Record<string, unknown>;

/** 只解析、不驗證：給網頁登入後顯示用 */
export function readIdToken(idToken: string): { header: Record<string, unknown>; claims: Record<string, unknown> } {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('id_token 格式不正確');
  return { header: decodeJson(parts[0]), claims: decodeJson(parts[1]) };
}

/** person:google:<sub> */
export const googleActor = (sub: string) => `person:google:${sub}`;

export function verifyGoogleBinding(
  idToken: string,
  keyId: string,
  config: GoogleConfig | undefined,
  trust: IdentityTrust | undefined,
): { ok: true; claims: GoogleClaims } | { ok: false; problem: string } {
  const fail = (problem: string) => ({ ok: false as const, problem });
  if (!config?.clientIds.length) return fail('Policy 沒有設定 Google 登入（identity.google）');
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    ({ header, claims } = readIdToken(idToken));
  } catch {
    return fail('id_token 格式不正確');
  }
  if (header.alg !== 'RS256') return fail('id_token 不是 RS256 簽章');
  const jwk = trust?.googleKeys.find((k) => k.kid === header.kid);
  if (!jwk) return fail('這台裝置還沒確認過簽發這份 id_token 的 Google 金鑰（請連上網路取得 Google 公鑰）');
  const [h, p, s] = idToken.split('.');
  if (!verifyRs256(jwk, utf8ToBytes(`${h}.${p}`), fromBase64Url(s))) return fail('id_token 的 Google 簽章無效');
  if (!GOOGLE_ISSUERS.includes(String(claims.iss))) return fail('id_token 不是 Google 簽發的');
  if (!config.clientIds.includes(String(claims.aud))) return fail('id_token 不是發給本平台的（aud 不符）');
  if (claims.nonce !== deviceKeyNonce(keyId)) return fail('id_token 綁定的不是這把裝置鑰（nonce 不符）');
  if (claims.email_verified === false) return fail('Google 帳號的 email 尚未驗證');
  const account = typeof claims.email === 'string' && !!config.accounts?.includes(claims.email.toLowerCase());
  if (config.hostedDomains.length && !account && !config.hostedDomains.includes(String(claims.hd ?? ''))) return fail(`不是學校網域的帳號，也不是登記的機關帳號（${claims.email ?? claims.hd ?? '個人帳號'}）`);
  if (typeof claims.sub !== 'string' || !claims.sub) return fail('id_token 缺少帳號 id（sub）');
  return {
    ok: true,
    claims: {
      sub: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : undefined,
      name: typeof claims.name === 'string' ? claims.name : undefined,
      hd: typeof claims.hd === 'string' ? claims.hd : undefined,
      iat: typeof claims.iat === 'number' ? claims.iat : undefined,
    },
  };
}
