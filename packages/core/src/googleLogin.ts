import { GOOGLE_CERTS_URL, GOOGLE_ISSUERS, readIdToken } from './identity';
import { verifyRs256 } from './rsa';
import { fromBase64Url, utf8ToBytes } from './encoding';
import type { RsaJwk } from './rsa';

/**
 * 伺服器端驗證學校 Google 帳號登入拿到的 id_token（線上選舉、議事手機投票共用），回傳帳號 id 與 email。
 * 和 gov.bind 不同：這裡只確認「現在登入的是誰」，所以會檢查有效期限。
 */
export function verifyIdToken(
  idToken: string,
  config: { clientId: string; domains: string[] },
  keys: RsaJwk[],
  nowMs: number,
): { ok: true; sub: string; email: string } | { ok: false; problem: string; unknownKey?: boolean } {
  const fail = (problem: string, unknownKey = false) => ({ ok: false as const, problem, unknownKey });
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    ({ header, claims } = readIdToken(idToken));
  } catch {
    return fail('登入資料格式不正確，請重新登入');
  }
  if (header.alg !== 'RS256') return fail('登入資料不是 Google 簽發的');
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return fail('無法確認 Google 簽章，請重新登入', true);
  const [h, p, s] = idToken.split('.');
  if (!verifyRs256(jwk, utf8ToBytes(`${h}.${p}`), fromBase64Url(s))) return fail('Google 簽章無效');
  if (!GOOGLE_ISSUERS.includes(String(claims.iss))) return fail('登入資料不是 Google 簽發的');
  if (claims.aud !== config.clientId) return fail('登入資料不是發給這個網站的，請重新登入');
  // Google 的 id_token 一小時內有效；多留五分鐘時鐘誤差
  if (typeof claims.exp !== 'number' || claims.exp * 1000 + 5 * 60_000 < nowMs) return fail('登入已過期，請重新登入');
  if (claims.email_verified === false) return fail('Google 帳號的 email 尚未驗證');
  const hd = String(claims.hd ?? '').toLowerCase();
  if (!config.domains.includes(hd)) return fail(`請用學校的 Google 帳號登入（${config.domains.join('、')}），目前是 ${hd || '個人帳號'}`);
  if (typeof claims.sub !== 'string' || !claims.sub || typeof claims.email !== 'string') return fail('登入資料缺少帳號');
  return { ok: true, sub: claims.sub, email: claims.email.toLowerCase() };
}

let cache: { keys: RsaJwk[]; at: number } | undefined;

/** Google 的簽章公鑰，快取一小時；遇到不認得的 kid 時強制更新 */
export async function googleKeys(force = false): Promise<RsaJwk[]> {
  if (cache && !force && Date.now() - cache.at < 3600_000) return cache.keys;
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) throw new Error(`無法取得 Google 公鑰（${res.status}）`);
  const body = (await res.json()) as { keys?: RsaJwk[] };
  cache = { keys: body.keys ?? [], at: Date.now() };
  return cache.keys;
}
