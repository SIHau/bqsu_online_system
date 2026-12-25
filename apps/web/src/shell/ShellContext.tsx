import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { browserEnv, deploymentGoogleConfig, indexedDbStore, initAuth, sessionTabStore, signOut, startLogin } from '../auth';
import type { AuthEnv, AuthState, StartOptions } from '../auth';
import { accessOf } from '../access/access';
import type { Access, RolesSummary } from '../access/access';
import type { GoogleConfig } from '@bqsu/core';
import { OPEN_FEATURES } from '../site';
import { DEFAULT_MAIN_NAV } from './routes';

/**
 * 外殼載入一次的共用狀態：我是誰（登入）、我的權限、開放功能。各頁用 useShell() 取用，不再各自載入。
 */
export interface Shell {
  ready: boolean;
  auth?: AuthState;
  access: Access;
  open: readonly string[];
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

export function ShellProvider({ children, env: given, roles }: { children: ReactNode; env?: AuthEnv; roles?: RolesSummary }) {
  const env = useMemo(() => given ?? browserEnv(indexedDbStore(), sessionTabStore()), [given]);
  const google = useMemo(() => deploymentGoogleConfig(), []);
  const [auth, setAuth] = useState<AuthState>();

  const refresh = useCallback(async () => {
    setAuth(await initAuth(env));
  }, [env]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo<Shell>(
    () => ({
      ready: !!auth,
      auth,
      // 職位由伺服器依帳本算好；治理帳本那一輪接上之前一律當作還沒啟用
      access: accessOf(auth?.account, roles),
      open: OPEN_FEATURES,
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
      refresh,
    }),
    [auth, env, google, refresh, roles],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
