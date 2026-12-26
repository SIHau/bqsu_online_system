import { useCallback, useEffect, useMemo, useState } from 'react';
import { useShell } from '../shell/ShellContext';
import { councilApi, errorText } from './api';
import type { CouncilApi } from './api';

export function useCouncilApi(): CouncilApi {
  const { auth } = useShell();
  return useMemo(() => councilApi(auth), [auth]);
}

/** 向伺服器讀一份資料；deps 變了重讀 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  const reload = useCallback(async () => {
    setError(undefined);
    try {
      setData(await run());
    } catch (e) {
      setError(errorText(e));
    }
  }, [run]);
  useEffect(() => {
    setData(undefined);
    void reload();
  }, [reload]);
  return { data, error, reload, setData };
}

/** 按鈕送出時：忙碌中不能再按、錯誤顯示在畫面上 */
export function useBusy() {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const run = useCallback(async (key: string, f: () => Promise<void>) => {
    setBusy(key);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(undefined);
    }
  }, []);
  return { busy, error, setError, run };
}
