import { sha256 } from '@noble/hashes/sha2.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { fromBase64Url } from './encoding';

/**
 * RS256（RSASSA-PKCS1-v1_5 + SHA-256）簽章驗證，只用來驗 Google 的 id_token。
 * 驗證是同步的純計算（不需要 WebCrypto），與其他簽章驗證一致；做法是 RFC 8017 §8.2.2：
 * 把簽章做模冪運算還原成 EM，再與「依規格自己組出來的 EM」逐位元組比較，不去解析填充內容。
 */
export interface RsaJwk {
  kty: 'RSA';
  kid: string;
  n: string;
  e: string;
  alg?: string;
}

/** SHA-256 的 DigestInfo 前綴（RFC 8017 §9.2 注 1） */
const SHA256_PREFIX = hexToBytes('3031300d060960864801650304020105000420');

const toBig = (b: Uint8Array) => {
  let x = 0n;
  for (const v of b) x = (x << 8n) | BigInt(v);
  return x;
};

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return result;
}

export function verifyRs256(jwk: RsaJwk, signingInput: Uint8Array, signature: Uint8Array): boolean {
  try {
    if (jwk.kty !== 'RSA') return false;
    const nBytes = fromBase64Url(jwk.n);
    const n = toBig(nBytes);
    const e = toBig(fromBase64Url(jwk.e));
    const k = nBytes[0] === 0 ? nBytes.length - 1 : nBytes.length;
    // 2048 位元以下的金鑰不接受
    if (k < 256 || signature.length !== k) return false;
    const s = toBig(signature);
    if (s >= n) return false;
    let m = modPow(s, e, n);
    const em = new Uint8Array(k);
    for (let i = k - 1; i >= 0; i--) {
      em[i] = Number(m & 0xffn);
      m >>= 8n;
    }
    const t = new Uint8Array([...SHA256_PREFIX, ...sha256(signingInput)]);
    const expected = new Uint8Array(k);
    expected[1] = 0x01;
    expected.fill(0xff, 2, k - t.length - 1);
    expected.set(t, k - t.length);
    let diff = 0;
    for (let i = 0; i < k; i++) diff |= em[i] ^ expected[i];
    return diff === 0;
  } catch {
    return false;
  }
}
