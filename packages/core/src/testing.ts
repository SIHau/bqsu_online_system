import { toBase64Url, utf8ToBytes } from './encoding';
import type { RsaJwk } from './rsa';

/**
 * 測試用：在本機產生一把 RSA 金鑰，假扮 Google 簽發 id_token。
 * 只給測試使用；真正的驗證者只信任自己從 Google 取得的公鑰。
 */
export async function fakeGoogleIssuer(bits = 2048) {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: bits, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const exported = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  const kid = `test-${Math.random().toString(36).slice(2, 10)}`;
  const jwk: RsaJwk = { kty: 'RSA', kid, n: exported.n!, e: exported.e!, alg: 'RS256' };
  const part = (o: unknown) => toBase64Url(utf8ToBytes(JSON.stringify(o)));
  return {
    jwk,
    async sign(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: 'RS256', kid, typ: 'JWT' }) {
      const input = `${part(header)}.${part(claims)}`;
      const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, utf8ToBytes(input)));
      return `${input}.${toBase64Url(sig)}`;
    },
    async signRaw(input: string) {
      return new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, utf8ToBytes(input)));
    },
  };
}
