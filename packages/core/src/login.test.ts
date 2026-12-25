import { beforeAll, describe, expect, it } from 'vitest';
import { generateKeyPair } from './keys';
import { deviceKeyNonce } from './identity';
import type { GoogleConfig, IdentityTrust } from './identity';
import { authorizeUrl, readLoginCallback, verifyLogin } from './login';
import type { LoginRequest } from './login';
import { fakeGoogleIssuer } from './testing';

const config: GoogleConfig = { clientIds: ['client-1'], hostedDomains: ['school.edu.tw'], accounts: ['council@gmail.com'] };
const device = generateKeyPair();
const now = Date.parse('2026-12-24T08:00:00Z');
let google: Awaited<ReturnType<typeof fakeGoogleIssuer>>;
let trust: IdentityTrust;

const claims = (over: Record<string, unknown> = {}) => ({
  iss: 'https://accounts.google.com',
  aud: 'client-1',
  sub: '1001',
  email: 'a310001@school.edu.tw',
  email_verified: true,
  hd: 'school.edu.tw',
  name: '王小明',
  nonce: deviceKeyNonce(device.id),
  iat: now / 1000,
  exp: now / 1000 + 3600,
  ...over,
});

beforeAll(async () => {
  google = await fakeGoogleIssuer();
  trust = { googleKeys: [google.jwk] };
});

describe('發起登入', () => {
  const req: LoginRequest = { state: 's1', returnTo: '/vote/AB12', purpose: 'member' };
  it('nonce 綁這台裝置鑰，學校帳號帶 hd 提示', () => {
    const u = new URL(authorizeUrl(config, 'https://example.org/', req, device.id));
    expect(u.searchParams.get('nonce')).toBe(deviceKeyNonce(device.id));
    expect(u.searchParams.get('state')).toBe('s1');
    expect(u.searchParams.get('hd')).toBe('school.edu.tw');
    expect(u.searchParams.get('response_type')).toBe('id_token');
  });
  it('機關帳號不帶 hd；可以帶 login_hint', () => {
    const u = new URL(authorizeUrl(config, 'https://example.org/', { ...req, purpose: 'organ' }, device.id, 'council@gmail.com'));
    expect(u.searchParams.has('hd')).toBe(false);
    expect(u.searchParams.get('login_hint')).toBe('council@gmail.com');
  });
  it('沒有設定 Google 登入時不能發起', () => {
    expect(() => authorizeUrl({ clientIds: [], hostedDomains: [] }, 'https://example.org/', req, device.id)).toThrow();
  });
});

describe('登入回來', () => {
  const saved: LoginRequest = { state: 's1', returnTo: '/election/X9', purpose: 'member' };
  it('不是登入回來的網址', () => {
    expect(readLoginCallback('', saved)).toEqual({ kind: 'none' });
    expect(readLoginCallback('#top', saved)).toEqual({ kind: 'none' });
    expect(readLoginCallback('', null)).toEqual({ kind: 'none' });
  });
  it('state 對得上才收下 id_token，並回到原本的頁面', () => {
    expect(readLoginCallback('#state=s1&id_token=abc', saved)).toEqual({ kind: 'token', idToken: 'abc', returnTo: '/election/X9', purpose: 'member' });
    expect(readLoginCallback('#state=other&id_token=abc', saved)).toMatchObject({ kind: 'error', returnTo: '/election/X9' });
    expect(readLoginCallback('#state=s1&id_token=abc', null)).toMatchObject({ kind: 'error', returnTo: '/' });
  });
  it('取消登入有清楚的訊息', () => {
    expect(readLoginCallback('#error=access_denied&state=s1', saved)).toMatchObject({ kind: 'error', message: '已取消登入' });
  });
  it('returnTo 只接受站內路徑', () => {
    expect(readLoginCallback('#state=s1&id_token=abc', { ...saved, returnTo: 'https://evil.example/' })).toMatchObject({ returnTo: '/' });
    expect(readLoginCallback('#state=s1&id_token=abc', { ...saved, returnTo: '//evil.example/' })).toMatchObject({ returnTo: '/' });
    expect(readLoginCallback('#state=s1&id_token=abc', { ...saved, returnTo: '/\\evil.example/' })).toMatchObject({ returnTo: '/' });
  });
});

describe('驗證登入', () => {
  it('學校帳號：回傳身分碼與到期時間', async () => {
    const r = verifyLogin(await google.sign(claims()), device.id, config, trust, now);
    expect(r).toMatchObject({ ok: true, account: { actor: 'person:google:1001', email: 'a310001@school.edu.tw', name: '王小明', expiresAt: now + 3600_000 } });
  });
  it('登記的機關帳號可以不是學校網域', async () => {
    const r = verifyLogin(await google.sign(claims({ email: 'council@gmail.com', hd: undefined })), device.id, config, trust, now);
    expect(r.ok).toBe(true);
  });
  it('過期、別的裝置鑰、別的用戶端、非學校網域都不接受', async () => {
    const other = generateKeyPair();
    expect(verifyLogin(await google.sign(claims()), device.id, config, trust, now + 2 * 3600_000)).toMatchObject({ ok: false, problem: '登入已過期，請重新登入' });
    expect(verifyLogin(await google.sign(claims()), other.id, config, trust, now).ok).toBe(false);
    expect(verifyLogin(await google.sign(claims({ aud: 'client-2' })), device.id, config, trust, now).ok).toBe(false);
    expect(verifyLogin(await google.sign(claims({ email: 'x@gmail.com', hd: undefined })), device.id, config, trust, now).ok).toBe(false);
  });
  it('不認得的金鑰要呼叫端重新取得 Google 公鑰', async () => {
    const r = verifyLogin(await google.sign(claims()), device.id, config, { googleKeys: [] }, now);
    expect(r).toMatchObject({ ok: false, unknownKey: true });
  });
});
