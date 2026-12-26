import { describe, expect, it } from 'vitest';
import { nextTheme, resolveTheme } from './theme';

describe('深色／淺色模式', () => {
  it('跟隨系統時看裝置設定，手動選擇時固定', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
  it('頁首按鈕依序切換：跟隨系統 → 淺色 → 深色 → 跟隨系統', () => {
    expect([nextTheme('system'), nextTheme('light'), nextTheme('dark')]).toEqual(['light', 'dark', 'system']);
  });
});
