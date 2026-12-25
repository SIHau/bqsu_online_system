import { describe, expect, it } from 'vitest';
import { generateKeyPair } from './keys';
import { signAction, verifyActionSignature } from './action';

describe('修改的裝置簽章', () => {
  const phone = generateKeyPair();
  const a = signAction('notice.put', { title: '公告', n: 1 }, phone, '2026-12-24T08:00:00Z');
  it('簽章對得上送出的裝置與內容', () => {
    expect(a.device).toBe(phone.id);
    expect(verifyActionSignature(a)).toBe(true);
  });
  it('內容、時間、裝置被改過就不通過', () => {
    expect(verifyActionSignature({ ...a, body: { title: '假公告', n: 1 } })).toBe(false);
    expect(verifyActionSignature({ ...a, at: '2026-12-25T08:00:00Z' })).toBe(false);
    expect(verifyActionSignature({ ...a, device: generateKeyPair().id })).toBe(false);
    expect(verifyActionSignature({ ...a, sig: 'garbage' })).toBe(false);
  });
});
