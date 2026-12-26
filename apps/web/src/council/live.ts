import { useEffect, useRef, useState } from 'react';

/**
 * 即時更新：每個機關一個房間（/api/council/<機關>/live）。伺服器只通知「哪場會議變了」，
 * 畫面收到後用自己的登入憑證重新讀取，所以連線本身不需要登入。
 * 連不上時每 10 秒自己重新讀取一次，並且每次斷線後重新連線（間隔逐次拉長，最多 30 秒）。
 */
export type LiveMessage = { kind: 'sitting'; id: string; version: number } | { kind: 'settings'; version: number };

export interface LiveDeps {
  socket?: (url: string) => WebSocket;
  location?: Pick<Location, 'protocol' | 'host'>;
}

export const liveUrl = (organ: string, loc: Pick<Location, 'protocol' | 'host'>) => `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/api/council/${encodeURIComponent(organ)}/live`;

export function parseLive(data: unknown): LiveMessage | null {
  try {
    const m = JSON.parse(String(data)) as Partial<LiveMessage>;
    if (m.kind === 'sitting' && typeof m.id === 'string' && typeof m.version === 'number') return m as LiveMessage;
    if (m.kind === 'settings' && typeof m.version === 'number') return m as LiveMessage;
  } catch {
    // 不是通知（例：pong）
  }
  return null;
}

/** 收到通知或該重新讀取時呼叫 onChange；回傳現在有沒有連上 */
export function useLive(organ: string | undefined, onChange: (msg: LiveMessage | null) => void, deps: LiveDeps = {}): boolean {
  const [connected, setConnected] = useState(false);
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    if (!organ) return;
    let ws: WebSocket | undefined;
    let stopped = false;
    let retry = 1000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    const poll = setInterval(() => {
      if (!ws || ws.readyState !== 1) cb.current(null);
    }, 10_000);
    const open = () => {
      if (stopped) return;
      try {
        ws = (deps.socket ?? ((u) => new WebSocket(u)))(liveUrl(organ, deps.location ?? location));
      } catch {
        timer = setTimeout(open, retry);
        return;
      }
      ws.onopen = () => {
        retry = 1000;
        setConnected(true);
        // 剛連上時重讀一次，補上斷線期間的變動
        cb.current(null);
        ping = setInterval(() => ws?.readyState === 1 && ws.send('ping'), 30_000);
      };
      ws.onmessage = (e) => {
        const m = parseLive(e.data);
        if (m) cb.current(m);
      };
      ws.onclose = () => {
        setConnected(false);
        clearInterval(ping);
        if (stopped) return;
        timer = setTimeout(open, retry);
        retry = Math.min(retry * 2, 30_000);
      };
    };
    open();
    return () => {
      stopped = true;
      clearInterval(poll);
      clearInterval(ping);
      clearTimeout(timer);
      ws?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organ]);
  return connected;
}
