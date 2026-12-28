import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { browserEnv, deploymentGoogleConfig, indexedDbStore, initAuth, sessionTabStore, signOut, startLogin } from '../auth';
import type { AuthEnv, AuthState, StartOptions } from '../auth';
import { accessOf } from '../access/access';
import { fetchRoles } from '../access/gov';
import type { Access, RolesSummary } from '../access/access';
import type { GoogleConfig } from '@bqsu/core';
import { fetchSite, siteTitle } from '../site';
import type { SiteInfo } from '../site';
import { DEFAULT_MAIN_NAV } from './routes';

/**
 * 外殼載入一次的共用狀態：我是誰（登入）、我的權限、開放功能。各頁用 useShell() 取用，不再各自載入。
 */
export interface Shell {
  ready: boolean;
  auth?: AuthState;
  access: Access;
  open: readonly string[];
  /** 網站標題：中央管理的網站設定，沒填時用部署設定的 */
  title: string;
  /** 網站設定與部署版本（問不到時沒有） */
  site?: SiteInfo;
  /** 重新讀網站設定（中央管理改過之後） */
  reloadSite(): Promise<void>;
  /** 主選單順序：登入後自訂的，沒有就用預設 */
  mainNav: readonly string[];
  /** 存自訂的主選單（跟著帳號走） */
  setMainNav(nav: string[] | undefined): Promise<void>;
  google?: GoogleConfig;
  login(opts?: StartOptions): void;
  logout(): Promise<void>;
  /** 重新向伺服器確認登入（例：登出某台裝置之後） */
  refresh(): Promise<void>;
  env: AuthEnv;
}

const Ctx = createContext<Shell | null>(null);

export function useShell(): Shell {
  const s = useContext(Ctx);
  if (!s) throw new Error('useShell 要在 ShellProvider 裡使用');
  return s;
}

export const useAccess = () => useShell().access;

export function ShellProvider({ children, env: given, roles: givenRoles }: { children: ReactNode; env?: AuthEnv; roles?: RolesSummary }) {
  const env = useMemo(() => given ?? browserEnv(indexedDbStore(), sessionTabStore()), [given]);
  const google = useMemo(() => deploymentGoogleConfig(), []);
  const [auth, setAuth] = useState<AuthState>();
  const [serverRoles, setServerRoles] = useState<RolesSummary>();
  const [site, setSite] = useState<SiteInfo>();
  const reloadSite = useCallback(async () => setSite(await fetchSite()), []);
  const roles = givenRoles ?? serverRoles;

  const refresh = useCallback(async () => {
    const next = await initAuth(env);
    setAuth(next);
    // 職位由伺服器依治理紀錄算好（測試時由 roles 直接給）
    setServerRoles(!givenRoles && next.token && !next.offline ? await fetchRoles(next.token) : undefined);
  }, [env, givenRoles]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    void reloadSite();
  }, [reloadSite]);

  const value = useMemo<Shell>(
    () => ({
      ready: !!auth,
      auth,
      // 職位由伺服器依治理紀錄算好；問不到時當作還沒啟用
      access: accessOf(auth?.account, roles),
      open: site?.settings.open ?? [],
      title: siteTitle(site),
      site,
      reloadSite,
      mainNav: auth?.account?.prefs?.nav?.length ? auth.account.prefs.nav : DEFAULT_MAIN_NAV,
      setMainNav: async (nav) => {
        if (!auth?.token) return;
        await env.api.setPrefs(auth.token, { nav: nav ?? [] });
        await refresh();
      },
      google,
      env,
      login: (opts) => {
        if (google) void startLogin(env, google, opts);
      },
      logout: async () => {
        if (auth) await signOut(env, auth);
        await refresh();
      },
      refresh: async () => {
        await refresh();
        await reloadSite();
      },
    }),
    [auth, env, google, refresh, roles, site, reloadSite],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
