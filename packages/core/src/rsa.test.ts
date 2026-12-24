import { describe, expect, it } from 'vitest';
import { utf8ToBytes } from './encoding';
import { verifyRs256 } from './rsa';
import { fakeGoogleIssuer } from './testing';

describe('RS256', () => {
  it('驗證 WebCrypto 產生的簽章；內容或簽章改一個位元組就不通過', async () => {
    const g = await fakeGoogleIssuer();
    const sig = await g.signRaw('header.payload');
    expect(verifyRs256(g.jwk, utf8ToBytes('header.payload'), sig)).toBe(true);
    expect(verifyRs256(g.jwk, utf8ToBytes('header.payloaD'), sig)).toBe(false);
    const bad = sig.slice();
    bad[10] ^= 1;
    expect(verifyRs256(g.jwk, utf8ToBytes('header.payload'), bad)).toBe(false);
  });
  it('拒絕太短的金鑰', async () => {
    const g = await fakeGoogleIssuer(1024);
    expect(verifyRs256(g.jwk, utf8ToBytes('m'), await g.signRaw('m'))).toBe(false);
  });
});
