import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { SITE_TITLE } from '../site';
import { Icon } from './Icon';
import { navItems } from './routes';
import type { NavItem, RouteDef } from './routes';
import { useShell } from './ShellContext';
import { THEME_LABELS, nextTheme, useTheme } from './theme';

/**
 * 全站外殼，沿用 studentgov 舊版的版面：
 * 電腦版頁首左邊是網站名稱，右邊是平台分頁與帳號；手機改成下方選單，其他系統收在「更多」面板。
 * 選單都從同一份路由表產生（navItems）。chrome 為 bare 的頁面（投票、投影）不顯示選單。
 */
export function Layout({ route, children }: { route: RouteDef | null; children: ReactNode }) {
  const shell = useShell();
  const items = navItems(shell.access, shell.open, route?.id, shell.mainNav);
  if (route?.chrome === 'bare') return <main className="bare">{children}</main>;
  return (
    <div className="app">
      <header className="platform">
        <div className="brand">
          <a href="/">
            <strong>{SITE_TITLE}</strong>
          </a>
        </div>
        <nav className="platform-nav" aria-label="平台">
          {items.map((i) => (
            <a key={i.id} className={i.current ? 'tab active' : 'tab'} href={i.href} aria-current={i.current ? 'page' : undefined}>
              {i.label}
              {i.testing && <span className="badge">測試</span>}
            </a>
          ))}
        </nav>
        <div className="header-tools">
          {shell.auth?.offline && <span className="tag warn">離線</span>}
          <ThemeButton />
          <AccountButton />
        </div>
      </header>
      <main className="page">{children}</main>
      <BottomNav items={items} />
    </div>
  );
}

/** 手機下方選單：主選單（最多 4 個）加「更多」；「更多」面板列出所有系統與說明 */
function BottomNav({ items }: { items: NavItem[] }) {
  const [open, setOpen] = useState(false);
  const main = items.filter((i) => i.place === 'main');
  const inMore = items.some((i) => i.current && i.place === 'more');
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [open]);
  return (
    <>
      <nav className="bottom-nav" aria-label="平台">
        {main.map((i) => (
          <a key={i.id} className={i.current ? 'active' : ''} href={i.href} aria-current={i.current ? 'page' : undefined}>
            <span className="nav-icon">
              <Icon name={i.icon} />
              {i.testing && <span className="badge">測試</span>}
            </span>
            <span>{i.short}</span>
          </a>
        ))}
        <button type="button" className={inMore || open ? 'active' : ''} onClick={() => setOpen(!open)} aria-expanded={open}>
          <Icon name={open ? 'close' : 'more'} />
          <span>更多</span>
        </button>
      </nav>
      {open && (
        <div className="sheet-backdrop" onClick={() => setOpen(false)}>
          <div className="sheet" role="dialog" aria-label="所有系統" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-grid">
              {items.map((i) => (
                <a key={i.id} className={i.current ? 'sheet-item active' : 'sheet-item'} href={i.href} onClick={() => setOpen(false)}>
                  <Icon name={i.icon} size={26} />
                  <strong>
                    {i.label}
                    {i.testing && <span className="badge">測試</span>}
                  </strong>
                  {i.hint && <span>{i.hint}</span>}
                </a>
              ))}
              <a className="sheet-item" href="/account" onClick={() => setOpen(false)}>
                <Icon name="user" size={26} />
                <strong>我的帳號</strong>
                <span>登入的裝置、主選單、外觀</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** 頁首的深色／淺色切換：每按一次換下一種，圖示顯示目前的選擇 */
function ThemeButton() {
  const [theme, setTheme] = useTheme();
  const next = nextTheme(theme);
  return (
    <button
      className="theme-toggle"
      onClick={() => setTheme(next)}
      title={`外觀：${THEME_LABELS[theme]}（按一下改成${THEME_LABELS[next]}）`}
      aria-label={`外觀：${THEME_LABELS[theme]}，按一下改成${THEME_LABELS[next]}`}
    >
      <Icon name={theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'auto'} size={20} />
    </button>
  );
}

/** 頁首右上角：登入後是頭像與名字（點進我的帳號），沒登入是「登入」按鈕 */
function AccountButton() {
  const { ready, auth } = useShell();
  if (!ready) return null;
  if (auth?.account) {
    const name = auth.account.name ?? auth.account.email ?? '我的帳號';
    return (
      <a className="account" href="/account" title={auth.account.email}>
        <span className="avatar" aria-hidden="true">
          {[...name.trim()][0] ?? '?'}
        </span>
        <span className="account-name">{name}</span>
      </a>
    );
  }
  return (
    <a className="button primary" href="/account">
      登入
    </a>
  );
}
