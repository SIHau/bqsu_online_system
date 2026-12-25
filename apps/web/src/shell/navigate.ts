import { useEffect, useState } from 'react';

/**
 * 站內換頁：網址是一般路徑，點站內連結時不重新載入整個網頁，只換畫面（history.pushState）。
 * 用一般的 <a href="/account">，不用特別的元件；外部連結、新分頁、下載照瀏覽器原本的行為。
 */

const EVENT = 'bqsu:navigate';

export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  if (opts.replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  dispatchEvent(new Event(EVENT));
  if (!opts.replace) scrollTo(0, 0);
}

/** 目前的路徑；換頁（站內連結、上一頁）時更新 */
export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const f = () => setPath(location.pathname);
    addEventListener('popstate', f);
    addEventListener(EVENT, f);
    return () => {
      removeEventListener('popstate', f);
      removeEventListener(EVENT, f);
    };
  }, []);
  return path;
}

/** 掛在最外層：攔下站內連結的點擊，改成不重新載入的換頁 */
export function interceptLinks(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element | null)?.closest?.('a');
  if (!a || a.target || a.hasAttribute('download')) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.preventDefault();
  navigate(url.pathname + url.search + url.hash);
}
