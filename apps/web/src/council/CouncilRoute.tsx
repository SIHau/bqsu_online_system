import { NotFoundCard } from '../shell/Cards';
import { useCouncilApi, useLoad } from './hooks';
import { LivePage } from './LivePage';
import { MotionPage } from './MotionPage';
import { OrganPage } from './OrganPage';
import { SittingPage } from './SittingPage';

/**
 * 議事的網址：
 * /council 能開會的機關；/council/<機關> 議員名單（第一頁）；/council/<機關>/sittings 會議列表；
 * /council/<機關>/settings 議事設定；/council/<機關>/sittings/<會議> 一場會議的議程；
 * …/sittings/<會議>/live 開會畫面；…/sittings/<會議>/doc/<議案> 議案關係文書。
 * 手機投票 /vote/<機關> 與投影畫面 /screen/<機關> 是不顯示選單的另外兩頁。
 */
export function CouncilRoute({ rest }: { rest: string[] }) {
  const [organ, tab, id, sub, subId] = rest;
  if (!organ) return <OrganList />;
  if (tab === 'sittings' && id && sub === 'live') return <LivePage organ={organ} id={id} />;
  if (tab === 'sittings' && id && sub === 'doc' && subId) return <MotionPage organ={organ} id={id} itemId={subId} />;
  if (tab === 'sittings' && id && !sub) return <SittingPage organ={organ} id={id} />;
  if (!tab || tab === 'sittings' || tab === 'settings') return <OrganPage organ={organ} tab={tab ?? 'roster'} />;
  return <NotFoundCard />;
}

function OrganList() {
  const api = useCouncilApi();
  const { data, error } = useLoad(() => api.organs(), [api]);
  return (
    <section className="card">
      <h1>議事</h1>
      <p className="muted">選擇要看的機關：會議、議程、名冊與議事設定。</p>
      {error && <p className="notice error">{error}</p>}
      {!data && !error && <p className="muted">載入中…</p>}
      <ul className="list">
        {data?.map((o) => (
          <li key={o.id}>
            <a href={`/council/${o.id}`}>{o.name}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
