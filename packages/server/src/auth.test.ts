import { beforeAll, describe, expect, it } from 'vitest';
import { BANQIAO_STUDENT_FORMAT, deviceKeyNonce, generateKeyPair } from '@bqsu/core';
import type { GoogleConfig, IdentityTrust } from '@bqsu/core';
import { fakeGoogleIssuer } from '@bqsu/core/testing';
import { MAX_DEVICES, accountsCsv, authenticate, listAccounts, login, originOf, renameDevice, setPrefs, signOut, signOutAllDevices, signOutDevice } from './auth';
import type { LoginRules } from './auth';
import { memoryStore } from './memoryStore';

const config: GoogleConfig = { clientIds: ['client-1'], hostedDomains: ['school.edu.tw'] };
const rules: LoginRules = { studentFormat: BANQIAO_STUDENT_FORMAT, organAccounts: ['council@gmail.com'] };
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
    email: '310001@school.edu.tw',
    hd: 'school.edu.tw',
    name: '王小明',
    nonce: deviceKeyNonce(deviceId),
    exp: T0 / 1000 + 3600,
    ...over,
  });

describe('登入憑證', () => {
  it('Google 登入換到憑證，憑證認得是誰、哪台裝置', async () => {
    const store = memoryStore();
    const r = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'Safari · iPhone' }, config, rules, trust, T0);
    expect(r).toMatchObject({ ok: true, newDevice: false, account: { actor: 'person:google:1001', email: '310001@school.edu.tw', kind: 'student', studentId: '310001', grade: '高三' } });
    if (!r.ok) return;
    const a = await authenticate(store, r.token, T0 + 1000);
    expect(a?.account.name).toBe('王小明');
    expect(a?.device).toMatchObject({ id: phone, label: 'Safari · iPhone' });
    expect(originOf(a!, T0 + 1000)).toMatchObject({ actor: 'person:google:1001', deviceLabel: 'Safari · iPhone', at: '2026-12-24T08:00:01.000Z' });
  });

  it('沒登入、亂填、過期的憑證都不認', async () => {
    const store = memoryStore();
    const r = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'x' }, config, rules, trust, T0);
    if (!r.ok) throw new Error(r.problem);
    expect(await authenticate(store, null, T0)).toBeNull();
    expect(await authenticate(store, 'nope', T0)).toBeNull();
    expect(await authenticate(store, r.token, T0 + 31 * 86_400_000)).toBeNull();
  });

  it('id_token 綁的是別台裝置就換不到憑證', async () => {
    const r = await login(memoryStore(), { idToken: await token(phone), deviceId: laptop, deviceLabel: 'x' }, config, rules, trust, T0);
    expect(r).toMatchObject({ ok: false, status: 401 });
  });

  it('非學校帳號、過期的 id_token 不能登入', async () => {
    const store = memoryStore();
    expect((await login(store, { idToken: await token(phone, { hd: undefined, email: 'x@gmail.com' }), deviceId: phone, deviceLabel: 'x' }, config, rules, trust, T0)).ok).toBe(false);
    expect((await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'x' }, config, rules, trust, T0 + 2 * 3600_000)).ok).toBe(false);
  });

  it('同一個帳號換新裝置登入時標出新裝置，兩台都列在裝置紀錄', async () => {
    const store = memoryStore();
    await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'Safari · iPhone' }, config, rules, trust, T0);
    const r = await login(store, { idToken: await token(laptop), deviceId: laptop, deviceLabel: 'Chrome · Windows' }, config, rules, trust, T0 + 60_000);
    expect(r).toMatchObject({ ok: true, newDevice: true });
    if (r.ok) expect(r.account.devices.map((d) => d.label)).toEqual(['Chrome · Windows', 'Safari · iPhone']);
    const again = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'Safari · iPhone' }, config, rules, trust, T0 + 120_000);
    expect(again).toMatchObject({ ok: true, newDevice: false });
  });

  it('把某台裝置登出：那台的憑證立即失效，另一台照常', async () => {
    const store = memoryStore();
    const a = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'p' }, config, rules, trust, T0);
    const b = await login(store, { idToken: await token(laptop), deviceId: laptop, deviceLabel: 'l' }, config, rules, trust, T0);
    if (!a.ok || !b.ok) throw new Error('login');
    expect(await signOutDevice(store, 'person:google:1001', phone, T0 + 1000)).toBe(true);
    expect(await authenticate(store, a.token, T0 + 2000)).toBeNull();
    expect(await authenticate(store, b.token, T0 + 2000)).not.toBeNull();
    // 本人重新登入那台裝置就恢復
    const c = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'p' }, config, rules, trust, T0 + 3000);
    if (!c.ok) throw new Error(c.problem);
    expect(await authenticate(store, c.token, T0 + 4000)).not.toBeNull();
  });

  it('登出只讓這張憑證失效', async () => {
    const store = memoryStore();
    const a = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'p' }, config, rules, trust, T0);
    if (!a.ok) throw new Error(a.problem);
    await signOut(store, a.token);
    expect(await authenticate(store, a.token, T0)).toBeNull();
  });

  it('裝置代碼格式不對就拒絕', async () => {
    expect(await login(memoryStore(), { idToken: 'x', deviceId: '<script>', deviceLabel: 'x' }, config, rules, trust, T0)).toMatchObject({ ok: false, status: 400 });
  });

  it('只有學號格式的學校帳號和登記的機關帳號能登入', async () => {
    const store = memoryStore();
    const teacher = await login(store, { idToken: await token(phone, { sub: '2', email: 'teacher.lin@school.edu.tw' }), deviceId: phone, deviceLabel: 'x' }, config, rules, trust, T0);
    expect(teacher).toMatchObject({ ok: false, status: 403 });
    const organ = await login(store, { idToken: await token(phone, { sub: '3', email: 'Council@gmail.com', hd: undefined }), deviceId: phone, deviceLabel: 'x' }, config, rules, trust, T0);
    expect(organ).toMatchObject({ ok: true, account: { kind: 'organ', email: 'council@gmail.com' } });
    const stranger = await login(store, { idToken: await token(phone, { sub: '4', email: '310002@gmail.com', hd: undefined }), deviceId: phone, deviceLabel: 'x' }, config, rules, trust, T0);
    expect(stranger.ok).toBe(false);
  });

  it('公用電腦的憑證 12 小時內有效、不延長', async () => {
    const store = memoryStore();
    const r = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'p', shared: true }, config, rules, trust, T0);
    if (!r.ok) throw new Error(r.problem);
    expect(r.device.shared).toBe(true);
    expect(await authenticate(store, r.token, T0 + 11 * 3600_000)).not.toBeNull();
    expect(await authenticate(store, r.token, T0 + 13 * 3600_000)).toBeNull();
  });

  it('全部裝置都登出', async () => {
    const store = memoryStore();
    const a = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'p' }, config, rules, trust, T0);
    const b = await login(store, { idToken: await token(laptop), deviceId: laptop, deviceLabel: 'l' }, config, rules, trust, T0);
    if (!a.ok || !b.ok) throw new Error('login');
    await signOutAllDevices(store, 'person:google:1001', T0 + 1000);
    expect(await authenticate(store, a.token, T0 + 2000)).toBeNull();
    expect(await authenticate(store, b.token, T0 + 2000)).toBeNull();
  });

  it('本人改的裝置名稱，之後登入不會被覆蓋', async () => {
    const store = memoryStore();
    await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'Chrome · Windows' }, config, rules, trust, T0);
    expect((await renameDevice(store, 'person:google:1001', phone, '家裡電腦'))?.label).toBe('家裡電腦');
    const r = await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'Chrome · Windows' }, config, rules, trust, T0 + 1000);
    if (r.ok) expect(r.device.label).toBe('家裡電腦');
  });

  it('只留最近 20 台，一年沒用的裝置自動刪除', async () => {
    const store = memoryStore();
    const old = generateKeyPair().id;
    await login(store, { idToken: await token(old), deviceId: old, deviceLabel: 'old' }, config, rules, trust, T0);
    const later = T0 + 400 * 86_400_000;
    let last;
    for (let i = 0; i < MAX_DEVICES + 2; i++) {
      const id = generateKeyPair().id;
      last = await login(store, { idToken: await token(id, { exp: later / 1000 + 3600 }), deviceId: id, deviceLabel: `d${i}` }, config, rules, trust, later + i * 1000);
    }
    if (!last?.ok) throw new Error('login');
    expect(last.account.devices).toHaveLength(MAX_DEVICES);
    expect(last.account.devices.some((d) => d.label === 'old')).toBe(false);
    expect(last.account.devices[0].label).toBe(`d${MAX_DEVICES + 1}`);
  });

  it('個人設定（主選單順序）存在帳號上，重新登入還在', async () => {
    const store = memoryStore();
    await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'p' }, config, rules, trust, T0);
    expect(await setPrefs(store, 'person:google:1001', { nav: ['laws', 'home', 'laws', '<x>'] })).toEqual({ nav: ['laws', 'home'] });
    const r = await login(store, { idToken: await token(laptop), deviceId: laptop, deviceLabel: 'l' }, config, rules, trust, T0 + 1000);
    if (r.ok) expect(r.account.prefs).toEqual({ nav: ['laws', 'home'] });
  });

  it('登入名單：一學年沒登入的預設不列出（不刪除）；匯出的 CSV 擋掉公式', async () => {
    const store = memoryStore();
    await login(store, { idToken: await token(phone), deviceId: phone, deviceLabel: 'Safari · iPhone' }, config, rules, trust, T0);
    await login(store, { idToken: await token(laptop, { sub: '1002', email: '410002@school.edu.tw', name: '=HYPERLINK("x")', exp: (T0 + 400 * 86_400_000) / 1000 }), deviceId: laptop, deviceLabel: 'Chrome' }, config, rules, trust, T0 + 400 * 86_400_000 - 7200_000);
    const later = T0 + 400 * 86_400_000;
    const shown = await listAccounts(store, later, false);
    expect(shown.accounts.map((a) => a.email)).toEqual(['410002@school.edu.tw']);
    expect(shown.hidden).toBe(1);
    const all = await listAccounts(store, later, true);
    expect(all.accounts).toHaveLength(2);
    expect(all.accounts[1]).toMatchObject({ studentId: '310001', grade: '高三', devices: 1 });
    const csv = accountsCsv(all.accounts);
    expect(csv.startsWith('\uFEFF姓名,email')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
