/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { NO_ROLES, generateKeyPair, signAction } from '@bqsu/core';
import type { Roles } from '@bqsu/core';
import { handleSite } from './site';
import type { SiteDeps } from './site';
import type { Me } from './council';
import { memoryStore } from './memoryStore';

const T0 = Date.parse('2026-12-28T04:00:00Z');
const at = new Date(T0).toISOString();
const key = generateKeyPair();
const me = (email: string): Me => ({
  account: { actor: `person:google:${email}`, email, name: email, kind: 'student', firstSeen: at, lastSeen: at, devices: [] },
  device: { id: key.id, label: 'Chrome · Windows', firstSeen: at, lastSeen: at },
});

function deps(roles: Roles, email = '310001@school.edu.tw', over: Partial<SiteDeps> = {}): SiteDeps {
  return { store: memoryStore(), whoami: async (r) => (r.headers.get('authorization') ? me(email) : null), roles: async () => roles, initiators: ['900001@school.edu.tw'], now: () => T0, ...over };
}
const get = (d: SiteDeps, path: string, auth = true) => handleSite(new Request(`https://x${path}`, { headers: auth ? { authorization: 'Bearer t' } : {} }), path, d);
const act = (d: SiteDeps, type: string, body: unknown) =>
  handleSite(new Request('https://x/api/site/act', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ action: signAction(type, body, key, at) }) }), '/api/site/act', d);

describe('網站設定 API', () => {
  it('所有人都能讀；預設沒有開放任何功能', async () => {
    const r = (await (await get(deps(NO_ROLES), '/api/site', false))!.json()) as any;
    expect(r.settings.open).toEqual([]);
    expect(r.features.map((f: any) => f.id)).toContain('council');
  });

  it('網站還沒啟用時只有部署設定指定的帳號能改', async () => {
    expect((await act(deps(NO_ROLES), 'site.features.set', { open: ['council'] }))!.status).toBe(403);
    const d = deps(NO_ROLES, '900001@school.edu.tw');
    expect((await act(d, 'site.features.set', { open: ['council'] }))!.status).toBe(200);
    expect(((await (await get(d, '/api/site'))!.json()) as any).settings.open).toEqual(['council']);
  });

  it('啟用後只有管理員與測試人員能改，修改寫進紀錄', async () => {
    const staff: Roles = { active: true, tester: false, admin: false, offices: [{ office: 'council/speaker', label: '學生議會議長', organ: 'council', caretaker: false, powers: ['meeting.convene'] }] };
    expect((await act(deps(staff), 'site.title.set', { title: '新標題' }))!.status).toBe(403);
    const d = deps({ ...staff, admin: true });
    expect((await act(d, 'site.title.set', { title: '新標題' }))!.status).toBe(200);
    expect((await act(d, 'site.title.set', { title: 'x'.repeat(41) }))!.status).toBe(400);
    const log = ((await (await get(d, '/api/site/log'))!.json()) as any).log;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ type: 'site.title.set', deviceLabel: 'Chrome · Windows', body: { title: '新標題' } });
  });

  it('沒有裝置簽章不收', async () => {
    const d = deps(NO_ROLES, '900001@school.edu.tw');
    const r = await handleSite(new Request('https://x/api/site/act', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ action: { type: 'site.title.set', body: { title: 'x' } } }) }), '/api/site/act', d);
    expect(r!.status).toBe(400);
  });
});
