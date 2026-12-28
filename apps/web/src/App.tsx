import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { AdminPage } from './admin/AdminPage';
import { CouncilRoute } from './council/CouncilRoute';
import { PeoplePage } from './people/PeoplePage';
import { ScreenPage } from './council/ScreenPage';
import { VotePage } from './council/VotePage';
import { Account } from './pages/Account';
import { Home } from './pages/Home';
import { ForbiddenCard, LoginCard, NotFoundCard } from './shell/Cards';
import { Layout } from './shell/Layout';
import { interceptLinks, usePath } from './shell/navigate';
import { gateOf, matchRoute } from './shell/routes';
import type { AuthEnv } from './auth';
import { ShellProvider, useShell } from './shell/ShellContext';

/** 路由表的 id → 頁面。之後搬過來的系統在這裡加一行 */
const PAGES: Record<string, (rest: string[]) => ReactNode> = {
  home: () => <Home />,
  account: () => <Account />,
  admin: (rest) => <AdminPage tab={rest[0] ?? 'status'} />,
  people: (rest) => <PeoplePage tab={rest[0] ?? ''} />,
  council: (rest) => <CouncilRoute rest={rest} />,
  // 每個機關固定一個投票網址；沒寫機關時是學生議會
  vote: (rest) => <VotePage organ={rest[0] ?? 'council'} />,
  screen: (rest) => <ScreenPage organ={rest[0] ?? 'council'} />,
};

function Router() {
  const path = usePath();
  const shell = useShell();
  const { route, rest } = matchRoute(path);
  useEffect(() => {
    document.addEventListener('click', interceptLinks);
    return () => document.removeEventListener('click', interceptLinks);
  }, []);
  useEffect(() => {
    document.title = route && route.id !== 'home' ? `${route.title}｜${shell.title}` : shell.title;
  }, [route, shell.title]);
  let page: ReactNode;
  if (!route) page = <NotFoundCard />;
  else if (!shell.ready) page = <p className="muted">載入中…</p>;
  else {
    const gate = gateOf(route, shell.access, shell.open);
    // 還沒開放的功能對一般人當作沒有這一頁
    page =
      gate === 'hidden' ? <NotFoundCard /> : gate === 'login' ? <LoginCard title={route.title} /> : gate === 'forbidden' ? <ForbiddenCard title={route.title} /> : PAGES[route.id]?.(rest) ?? <NotFoundCard />;
  }
  // 還沒開放、只有測試人員看得到的頁面，頁面上方標示「測試中」
  const testing = !!route?.feature && !shell.open.includes(route.feature);
  return (
    <Layout route={route}>
      {testing && shell.ready && <p className="notice warn">測試中：這個功能還沒開放，只有測試人員與管理員看得到。</p>}
      {page}
    </Layout>
  );
}

/** env：預覽版傳入假的登入環境；正式網站不傳 */
export function App({ env }: { env?: AuthEnv } = {}) {
  return (
    <ShellProvider env={env}>
      <Router />
    </ShellProvider>
  );
}
