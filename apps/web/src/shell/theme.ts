import { useEffect, useState } from 'react';

/**
 * 深色／淺色模式。選擇存在這台裝置（沒登入也能用）：
 * system 跟隨裝置的設定，light、dark 固定。實際套用寫在 <html data-theme>，CSS 依它換顏色。
 * index.html 在載入程式前就先套用一次，避免打開時閃一下白畫面。
 */

export type ThemeChoice = 'system' | 'light' | 'dark';
export const THEME_KEY = 'bqsu.theme';
export const THEME_LABELS: Record<ThemeChoice, string> = { system: '跟隨系統', light: '淺色', dark: '深色' };
const ORDER: ThemeChoice[] = ['system', 'light', 'dark'];

export const nextTheme = (t: ThemeChoice): ThemeChoice => ORDER[(ORDER.indexOf(t) + 1) % ORDER.length];

export const resolveTheme = (choice: ThemeChoice, systemDark: boolean): 'light' | 'dark' => (choice === 'system' ? (systemDark ? 'dark' : 'light') : choice);

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

const media = () => matchMedia('(prefers-color-scheme: dark)');

function apply(choice: ThemeChoice) {
  const mode = resolveTheme(choice, media().matches);
  document.documentElement.dataset.theme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#1b2028' : '#1f4e79');
}

/** 目前的選擇與切換函式；選「跟隨系統」時，裝置切換深淺色會立即跟著變 */
export function useTheme(): [ThemeChoice, (t: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme);
  useEffect(() => {
    apply(choice);
    if (choice !== 'system') return;
    const m = media();
    const f = () => apply('system');
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [choice]);
  useEffect(() => {
    // 別的分頁改了也跟著換
    const f = (e: StorageEvent) => e.key === THEME_KEY && setChoice(readTheme());
    addEventListener('storage', f);
    return () => removeEventListener('storage', f);
  }, []);
  const set = (t: ThemeChoice) => {
    try {
      if (t === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, t);
    } catch {
      // 不能存（部分無痕模式）：這次有效，下次回到跟隨系統
    }
    setChoice(t);
  };
  return [choice, set];
}
