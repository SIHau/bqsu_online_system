import { describe, expect, it } from 'vitest';
import { generateKeyPair, signAction } from '@bqsu/core';
import { checkAction, logEntry, verifyLogEntry } from './log';
import type { Account, Device } from './auth';

const T0 = Date.parse('2026-12-24T08:00:00Z');
const phone = generateKeyPair();
const device: Device = { id: phone.id, label: 'Safari · iPhone', firstSeen: '', lastSeen: '' };
const me = { account: { actor: 'person:google:1', email: '310001@school.edu.tw', kind: 'student', firstSeen: '', lastSeen: '', devices: [device] } satisfies Account, device };
const at = new Date(T0).toISOString();

describe('修改紀錄', () => {
  it('登入的裝置簽的修改寫進紀錄，事後可以重驗', () => {
    const r = checkAction(me, signAction('notice.put', { title: '公告' }, phone, at), 'notice.put', T0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const e = logEntry(me, r.action, T0);
    expect(e).toMatchObject({ actor: 'person:google:1', deviceLabel: 'Safari · iPhone', type: 'notice.put', body: { title: '公告' } });
    expect(verifyLogEntry(e)).toBe(true);
    expect(verifyLogEntry({ ...e, body: { title: '改過' }, action: { ...e.action, body: { title: '改過' } } })).toBe(false);
  });
  it('別台裝置簽的、種類不符、時間差太多、沒簽章都不收', () => {
    const other = generateKeyPair();
    expect(checkAction(me, signAction('notice.put', {}, other, at), 'notice.put', T0)).toMatchObject({ ok: false, problem: '簽章不是這次登入的裝置' });
    expect(checkAction(me, signAction('notice.delete', {}, phone, at), 'notice.put', T0).ok).toBe(false);
    expect(checkAction(me, signAction('notice.put', {}, phone, at), 'notice.put', T0 + 3600_000).ok).toBe(false);
    expect(checkAction(me, undefined, 'notice.put', T0)).toMatchObject({ ok: false, problem: '缺少裝置簽章' });
  });
});
