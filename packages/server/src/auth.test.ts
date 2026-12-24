import { beforeAll, describe, expect, it } from 'vitest';
import { deviceKeyNonce, generateKeyPair } from '@bqsu/core';
import type { GoogleConfig, IdentityTrust } from '@bqsu/core';
import { fakeGoogleIssuer } from '@bqsu/core/testing';
import { authenticate, login, originOf, signOut, signOutDevice } from './auth';
import { memoryStore } from './memoryStore';

const config: GoogleConfig = { clientIds: ['client-1'], hostedDomains: ['school.edu.tw'] };
const T0 = Date.parse('2026-12-24T08:00:00Z');
const phone = generateKeyPair().id;
const laptop = generateKeyPair().id;
let google: Awaited<ReturnType<typeof fakeGoogleIssuer>>;
let trust: IdentityTrust;

beforeAll(async () => {
  google = await fakeGoogleIssuer();
  trust = { googleKeys: [google.jwk] };
});

const token = (deviceId: string, over: Record<string, unknown> = {}) =>
  google.sign({
    iss: 'https://accounts.google.com',
    aud: 'client-1',
    sub: '1001',
    email: 'A310001@school.edu.tw',
    hd: 'school.edu.tw',
    name: '王小明',
    nonce: deviceKeyNonce(deviceId),
    exp: T0 / 1000 + 3600,
    ...over,
  });

describe('登入憑證', () => {
  it('Google 登入換到憑證，憑證認得是誰、哪台裝置', async () => {
    const store = memoryStore();
    const r = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'Safari · iPhone' }, config, trust, T0);
    expect(r).toMatchObject({ ok: true, newDevice: false, account: { actor: 'person:google:1001', email: 'a310001@school.edu.tw' } });
    if (!r.ok) return;
    const a = await authenticate(store, r.token, T0 + 1000);
    expect(a?.account.name).toBe('王小明');
    expect(a?.device).toMatchObject({ id: phone, label: 'Safari · iPhone' });
    expect(originOf(a!, T0 + 1000)).toMatchObject({ actor: 'person:google:1001', deviceLabel: 'Safari · iPhone', at: '2026-12-24T08:00:01.000Z' });
  });

  it('沒登入、亂填、過期的憑證都不認', async () => {
    const store = memoryStore();
    const r = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'x' }, config, trust, T0);
    if (!r.ok) throw new Error(r.problem);
    expect(await authenticate(store, null, T0)).toBeNull();
    expect(await authenticate(store, 'nope', T0)).toBeNull();
    expect(await authenticate(store, r.token, T0 + 31 * 86_400_000)).toBeNull();
  });

  it('id_token 綁的是別台裝置就換不到憑證', async () => {
    const r = await login(memoryStore(), { idToken: await token(phone), deviceId: laptop, deviceLabel: 'x' }, config, trust, T0);
    expect(r).toMatchObject({ ok: false, status: 401 });
  });

  it('非學校帳號、過期的 id_token 不能登入', async () => {
    const store = memoryStore();
    expect((await login(store, { idToken: await token(phone, { hd: undefined, email: 'x@gmail.com' }), deviceId: phone, deviceLabel: 'x' }, config, trust, T0)).ok).toBe(false);
    expect((await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'x' }, config, trust, T0 + 2 * 3600_000)).ok).toBe(false);
  });

  it('同一個帳號換新裝置登入時標出新裝置，兩台都列在裝置紀錄', async () => {
    const store = memoryStore();
    await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'Safari · iPhone' }, config, trust, T0);
    const r = await login(store, { idToken: await token(laptop), deviceId: laptop, deviceLabel: 'Chrome · Windows' }, config, trust, T0 + 60_000);
    expect(r).toMatchObject({ ok: true, newDevice: true });
    if (r.ok) expect(r.account.devices.map((d) => d.label)).toEqual(['Chrome · Windows', 'Safari · iPhone']);
    const again = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'Safari · iPhone' }, config, trust, T0 + 120_000);
    expect(again).toMatchObject({ ok: true, newDevice: false });
  });

  it('把某台裝置登出：那台的憑證立即失效，另一台照常', async () => {
    const store = memoryStore();
    const a = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'p' }, config, trust, T0);
    const b = await login(store, { idToken: await token(laptop), deviceId: laptop, deviceLabel: 'l' }, config, trust, T0);
    if (!a.ok || !b.ok) throw new Error('login');
    expect(await signOutDevice(store, 'person:google:1001', phone, T0 + 1000)).toBe(true);
    expect(await authenticate(store, a.token, T0 + 2000)).toBeNull();
    expect(await authenticate(store, b.token, T0 + 2000)).not.toBeNull();
    // 本人重新登入那台裝置就恢復
    const c = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'p' }, config, trust, T0 + 3000);
    if (!c.ok) throw new Error(c.problem);
    expect(await authenticate(store, c.token, T0 + 4000)).not.toBeNull();
  });

  it('登出只讓這張憑證失效', async () => {
    const store = memoryStore();
    const a = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'p' }, config, trust, T0);
    if (!a.ok) throw new Error(a.problem);
    await signOut(store, a.token);
    expect(await authenticate(store, a.token, T0)).toBeNull();
  });

  it('裝置代碼格式不對就拒絕', async () => {
    expect(await login(memoryStore(), { idToken: 'x', deviceId: '<script>', deviceLabel: 'x' }, config, trust, T0)).toMatchObject({ ok: false, status: 400 });
  });
});
