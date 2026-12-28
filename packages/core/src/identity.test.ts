import { beforeAll, describe, expect, it } from 'vitest';
import { deviceKeyNonce, generateKeyPair, verifyGoogleBinding } from './index';
import type { GoogleConfig, IdentityTrust } from './index';
import { fakeGoogleIssuer } from './testing';

const CLIENT = 'test-client.apps.googleusercontent.com';
const config: GoogleConfig = { clientIds: [CLIENT], hostedDomains: ['school.example.edu.tw'] };

let google: Awaited<ReturnType<typeof fakeGoogleIssuer>>;
let trust: IdentityTrust;

/** 模擬一位學生在一台裝置上用學校 Google 帳號登入 */
async function student(sub: string, claims: Record<string, unknown> = {}) {
  const key = generateKeyPair();
  const idToken = await google.sign({
    iss: 'https://accounts.google.com',
    aud: CLIENT,
    sub,
    email: `${sub}@school.example.edu.tw`,
    email_verified: true,
    hd: 'school.example.edu.tw',
    nonce: deviceKeyNonce(key.id),
    iat: 1791950000,
    exp: 1791953600,
    ...claims,
  });
  return { key, idToken };
}

beforeAll(async () => {
  google = await fakeGoogleIssuer();
  trust = { googleKeys: [google.jwk] };
});

describe('學校 Google 帳號綁定裝置鑰', () => {
  it('Google 背書的裝置鑰對上學校帳號', async () => {
    const s = await student('p1');
    const r = verifyGoogleBinding(s.idToken, s.key.id, config, trust);
    expect(r.ok && r.claims.email).toBe('p1@school.example.edu.tw');
  });

  it('沒有信任的 Google 公鑰時，學校帳號一律無法確認', async () => {
    const s = await student('p1');
    const r = verifyGoogleBinding(s.idToken, s.key.id, config, undefined);
    expect(!r.ok && r.problem).toMatch('還沒確認過簽發這份 id_token 的 Google 金鑰');
  });

  it('自己簽的假 token、別的用戶端、非學校網域、nonce 不符都不接受', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ aud: 'other-app' }, 'aud 不符'],
      [{ hd: undefined, email: 'x@gmail.com' }, '不是學校網域的帳號'],
      [{ nonce: deviceKeyNonce(generateKeyPair().id) }, 'nonce 不符'],
      [{ iss: 'https://evil.example' }, '不是 Google 簽發的'],
    ];
    for (const [claims, problem] of cases) {
      const s = await student('px', claims);
      const r = verifyGoogleBinding(s.idToken, s.key.id, config, trust);
      expect(!r.ok && r.problem).toMatch(problem);
    }
    const impostor = await fakeGoogleIssuer();
    const key = generateKeyPair();
    const forged = await impostor.sign(
      { iss: 'https://accounts.google.com', aud: CLIENT, sub: 'p1', hd: 'school.example.edu.tw', nonce: deviceKeyNonce(key.id) },
      { alg: 'RS256', kid: google.jwk.kid },
    );
    const r = verifyGoogleBinding(forged, key.id, config, trust);
    expect(!r.ok && r.problem).toBe('id_token 的 Google 簽章無效');
  });

  it('偷到別人的 id_token 也沒用：token 只綁原本那把裝置鑰', async () => {
    const victim = await student('victim');
    const thief = generateKeyPair();
    const r = verifyGoogleBinding(victim.idToken, thief.id, config, trust);
    expect(!r.ok && r.problem).toMatch('nonce 不符');
  });
});
