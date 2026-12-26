import { useCallback, useEffect, useRef, useState } from 'react';
import type { Sitting } from '@bqsu/core';
import { errorText } from './api';
import type { OrganCouncil, SittingSummary } from './api';
import { useCouncilApi } from './hooks';
import { useLive } from './live';

/** 手機投票與投影畫面沒有指定會議時：這個機關正在開的會（同時有好幾場時取日期最近的） */
export const openSitting = (list: SittingSummary[]) => list.find((s) => s.status === 'open');

/**
 * 開會用的資料：機關設定與一場會議，有變動時即時重新讀取。
 * sittingId 沒給時跟著「正在開的會」走（每個機關固定一個投票房間）。
 */
export function useRoom(organ: string, sittingId?: string) {
  const api = useCouncilApi();
  const [data, setData] = useState<OrganCouncil>();
  const [sitting, setSitting] = useState<Sitting | null>();
  const [error, setError] = useState<string>();
  const current = useRef<Sitting | null | undefined>(undefined);
  current.current = sitting;

  const load = useCallback(async () => {
    try {
      const o = await api.organ(organ);
      setData(o);
      const id = sittingId ?? openSitting(o.sittings)?.id;
      setSitting(id ? await api.sitting(organ, id) : null);
      setError(undefined);
    } catch (e) {
      setError(errorText(e));
    }
  }, [api, organ, sittingId]);

  useEffect(() => {
    void load();
  }, [load]);

  const connected = useLive(organ, (m) => {
    const s = current.current;
    // 自己剛做的動作已經更新過了；別場會議的變動（指定會議時）不用管
    if (m?.kind === 'sitting' && s && m.id === s.id && m.version <= s.version) return;
    if (m?.kind === 'sitting' && sittingId && m.id !== sittingId) return;
    void load();
  });

  return { data, sitting, setSitting, error, reload: load, connected };
}
