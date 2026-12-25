import { GOOGLE_CERTS_URL } from './identity';
import type { RsaJwk } from './rsa';

// 伺服器驗證登入請用 login.ts 的 verifyLogin（全站同一個驗證）。

let cache: { keys: RsaJwk[]; at: number } | undefined;

/** 伺服器端用：Google 的簽章公鑰，快取一小時；遇到不認得的 kid 時用 force 強制更新 */
export async function googleKeys(force = false): Promise<RsaJwk[]> {
  if (cache && !force && Date.now() - cache.at < 3600_000) return cache.keys;
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) throw new Error(`無法取得 Google 公鑰（${res.status}）`);
  const body = (await res.json()) as { keys?: Array<Record<string, unknown>> };
  cache = { keys: rsaKeys(body.keys ?? []), at: Date.now() };
  return cache.keys;
}

/** 從 Google 的 JWKS 留下 RS256 公鑰 */
export function rsaKeys(keys: Array<Record<string, unknown>>): RsaJwk[] {
  return keys
    .filter((k) => k.kty === 'RSA' && typeof k.kid === 'string' && typeof k.n === 'string' && typeof k.e === 'string')
    .map((k) => ({ kty: 'RSA', kid: k.kid as string, n: k.n as string, e: k.e as string, alg: 'RS256' }));
}

/** 把新取得的金鑰併入舊的（以 kid + n 去重）；舊金鑰保留，Google 輪替後仍能驗證以前的帳號綁定 */
export function mergeKeys(old: RsaJwk[], fresh: RsaJwk[]): RsaJwk[] {
  const seen = new Set(old.map((k) => `${k.kid}|${k.n}`));
  return [...old, ...fresh.filter((k) => !seen.has(`${k.kid}|${k.n}`))];
}
