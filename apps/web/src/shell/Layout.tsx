import { useState } from 'react';
import type { ReactNode } from 'react';
import { SITE_TITLE } from '../site';
import { Icon } from './Icon';
import { navItems } from './routes';
import type { NavItem, RouteDef } from './routes';
import { useShell } from './ShellContext';
import { THEME_LABELS, nextTheme, useTheme } from './theme';

/**
 * 全站外殼：電腦版是頁首選單，手機是下方選單，兩者都從同一份路由表產生（navItems）。
 * chrome 為 bare 的頁面（投票、投影）不顯示選單。
 */
export function Layout({ route, children }: { route: RouteDef | null; children: ReactNode }) {
  const shell = useShell();
  const items = navItems(shell.access, shell.open, route?.id, shell.mainNav);
  const [moreOpen, setMoreOpen] = useState(false);
  if (route?.chrome === 'bare') return <main className="bare">{children}</main>;
  const main = items.filter((i) => i.place === 'main');
  const more = items.filter((i) => i.place === 'more');
  return (
    <div className="app">
      <header className="top">
        <a className="brand" href="/">
          {SITE_TITLE}
        </a>
        <nav className="top-nav" aria-label="主選單">
          {items.map((i) => (
            <NavLink key={i.id} item={i} />
          ))}
        </nav>
        {shell.auth?.offline && <span className="tag warn">離線</span>}
        <ThemeButton />
        <AccountButton />
      </header>
      <main className="page">{children}</main>
      <nav className="bottom-nav" aria-label="主選單">
        {main.map((i) => (
          <NavLink key={i.id} item={i} stacked />
        ))}
        {more.length > 0 && (
          <button className={`nav-link stacked${moreOpen ? ' current' : ''}`} onClick={() => setMoreOpen(!moreOpen)}>
            <Icon name="more" />
            <span>更多</span>
          </button>
        )}
        <AccountButton stacked />
      </nav>
      {moreOpen && (
        <div className="sheet" role="dialog" aria-label="更多" onClick={() => setMoreOpen(false)}>
          <div className="sheet-body">
            {more.map((i) => (
              <NavLink key={i.id} item={i} />
            ))}
          </div>
        </div>
      )}
    </div>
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
      <Icon name={theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'auto'} />
    </button>
  );
}

function NavLink({ item, stacked }: { item: NavItem; stacked?: boolean }) {
  return (
    <a className={`nav-link${stacked ? ' stacked' : ''}${item.current ? ' current' : ''}`} href={item.href} aria-current={item.current ? 'page' : undefined}>
      <Icon name={item.icon} />
      <span>{item.label}</span>
      {item.testing && <span className="badge">測試</span>}
    </a>
  );
}

function AccountButton({ stacked }: { stacked?: boolean }) {
  const { ready, auth } = useShell();
  if (!ready) return <span className={`nav-link${stacked ? ' stacked' : ''}`} />;
  if (auth?.account) {
    const name = auth.account.name ?? auth.account.email ?? '我的帳號';
    return (
      <a className={`nav-link account${stacked ? ' stacked' : ''}`} href="/account" title={auth.account.email}>
        <span className="avatar" aria-hidden="true">
          {name.slice(0, 1)}
        </span>
        <span>{stacked ? '我的' : name}</span>
      </a>
    );
  }
  return (
    <a className={`nav-link login${stacked ? ' stacked' : ''}`} href="/account">
      <Icon name="user" />
      <span>登入</span>
    </a>
  );
}
