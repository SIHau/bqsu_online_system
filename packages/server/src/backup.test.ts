/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { NO_ROLES, generateKeyPair, signAction } from '@bqsu/core';
import type { Roles } from '@bqsu/core';
import { backupDigest, checkBackup, handleBackup } from './backup';
import type { BackupDeps } from './backup';
import type { Me } from './council';
import { logEntry } from './log';
import { memoryStore } from './memoryStore';

const T0 = Date.parse('2026-12-28T04:00:00Z');
const at = new Date(T0).toISOString();
const key = generateKeyPair();
const admin: Me = {
  account: { actor: 'person:google:900001', email: '900001@school.edu.tw', name: '系統設計者', kind: 'student', firstSeen: at, lastSeen: at, devices: [] },
  device: { id: key.id, label: 'Chrome · Windows', firstSeen: at, lastSeen: at },
};

async function setup(roles: Roles = NO_ROLES) {
  const gov = memoryStore();
  const council = memoryStore();
  // 一筆網站設定的修改（附裝置簽章）與一場會議
  const a = signAction('site.title.set', { title: '板中' }, key, at);
  await gov.put('site:settings', { title: '板中', open: [], studentFormat: { pattern: '^[0-9]{6}$', grades: [] } });
  await gov.put('site:n', 1);
  await gov.put('site:entry:000001', logEntry(admin, a, T0));
  await council.put('council:sitting:s1', { id: 's1', title: '第一次大會' });
  const deps: BackupDeps = {
    store: gov,
    council: { dump: async () => Object.fromEntries(await council.list!('council:')), replace: async (d) => { for (const k of Object.keys(Object.fromEntries(await council.list!('council:')))) await council.delete(k); for (const [k, v] of Object.entries(d)) await council.put(k, v); } },
    whoami: async (r) => (r.headers.get('authorization') ? admin : null),
    roles: async () => roles,
    initiators: [admin.account.email!],
    now: () => T0,
  };
  return { gov, council, deps };
}
const post = (d: BackupDeps, path: string, body: unknown) => handleBackup(new Request(`https://x${path}`, { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify(body) }), path, d);

describe('整站備份', () => {
  it('下載的備份含治理紀錄、網站設定、議事；還原後資料回到備份時，下載與還原都記下來', async () => {
    const { gov, council, deps } = await setup();
    const backup = ((await (await post(deps, '/api/backup/export', { action: signAction('backup.export', {}, key, at) }))!.json()) as any).backup;
    expect(Object.keys(backup.stores.gov)).toContain('site:settings');
    expect(Object.keys(backup.stores.council)).toEqual(['council:sitting:s1']);
    expect(Object.keys(backup.stores.gov).some((k) => k.startsWith('backup:'))).toBe(false);

    await gov.put('site:settings', { title: '被改掉', open: [], studentFormat: { pattern: 'x', grades: [] } });
    await council.put('council:sitting:s2', { id: 's2' });
    const check = ((await (await post(deps, '/api/backup/check', { backup }))!.json()) as any).summary;
    expect(check).toMatchObject({ govStatus: 'none', siteChanges: 1, sittings: 1, signatures: 1 });

    const r = await post(deps, '/api/backup/restore', { action: signAction('backup.restore', { digest: backup.digest, at: backup.at }, key, at), backup });
    expect(r!.status).toBe(200);
    expect(((await gov.get('site:settings')) as any).title).toBe('板中');
    expect(await council.get('council:sitting:s2')).toBeUndefined();
    const log = ((await (await handleBackup(new Request('https://x/api/backup/log', { headers: { authorization: 'Bearer t' } }), '/api/backup/log', deps))!.json()) as any).log;
    expect(log.map((l: any) => l.type)).toEqual(['backup.restore', 'backup.export']);
    expect(log[0]).toMatchObject({ digest: backup.digest, deviceLabel: 'Chrome · Windows' });
  });

  it('被改過的備份檔、簽章對不上的備份檔都不收', async () => {
    const { deps } = await setup();
    const backup = ((await (await post(deps, '/api/backup/export', { action: signAction('backup.export', {}, key, at) }))!.json()) as any).backup;
    const tampered = structuredClone(backup);
    tampered.stores.council['council:sitting:s1'].title = '改過';
    expect(checkBackup(tampered, T0)).toMatchObject({ ok: false, problem: expect.stringContaining('雜湊') });
    // 連雜湊一起重算也不行：裝置簽章對不上
    const forged = structuredClone(backup);
    forged.stores.gov['site:entry:000001'].action.body = { title: '偽造' };
    forged.digest = backupDigest(forged.stores);
    expect(checkBackup(forged, T0)).toMatchObject({ ok: false, problem: expect.stringContaining('裝置簽章') });
    expect(checkBackup({ format: 'other' }, T0).ok).toBe(false);
    // 簽章裡的備份和送來的不同
    const r = await post(deps, '/api/backup/restore', { action: signAction('backup.restore', { digest: 'sha256:00' }, key, at), backup });
    expect(r!.status).toBe(400);
  });

  it('只有管理員與測試人員；網站還沒啟用時是部署設定指定的帳號', async () => {
    const staff: Roles = { active: true, tester: false, admin: false, offices: [{ office: 'council/speaker', label: '議長', organ: 'council', caretaker: false, powers: ['meeting.convene'] }] };
    const { deps } = await setup(staff);
    expect((await post(deps, '/api/backup/export', { action: signAction('backup.export', {}, key, at) }))!.status).toBe(403);
    const ok = await setup({ ...staff, tester: true });
    expect((await post(ok.deps, '/api/backup/export', { action: signAction('backup.export', {}, key, at) }))!.status).toBe(200);
    expect((await post(ok.deps, '/api/backup/export', {}))!.status).toBe(400);
  });
});
