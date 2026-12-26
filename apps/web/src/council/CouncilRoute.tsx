import { useEffect } from 'react';
import { navigate } from '../shell/navigate';
import { NotFoundCard } from '../shell/Cards';
import { LivePage } from './LivePage';
import { MotionPage } from './MotionPage';
import { OrganPage } from './OrganPage';
import { SittingPage } from './SittingPage';

/**
 * 議事的網址：
 * 開會功能只給學生議會用（機關代號 council），/council 直接轉到 /council/council。
 * /council/<機關> 議員名單（第一頁）；/council/<機關>/sittings 會議列表；
 * /council/<機關>/settings 議事設定；/council/<機關>/sittings/<會議> 一場會議的議程；
 * …/sittings/<會議>/live 開會畫面；…/sittings/<會議>/doc/<議案> 議案關係文書。
 * 手機投票 /vote/<機關> 與投影畫面 /screen/<機關> 是不顯示選單的另外兩頁。
 */
export function CouncilRoute({ rest }: { rest: string[] }) {
  const [organ, tab, id, sub, subId] = rest;
  if (!organ) return <ToCouncil />;
  if (tab === 'sittings' && id && sub === 'live') return <LivePage organ={organ} id={id} />;
  if (tab === 'sittings' && id && sub === 'doc' && subId) return <MotionPage organ={organ} id={id} itemId={subId} />;
  if (tab === 'sittings' && id && !sub) return <SittingPage organ={organ} id={id} />;
  if (!tab || tab === 'sittings' || tab === 'settings') return <OrganPage organ={organ} tab={tab ?? 'roster'} />;
  return <NotFoundCard />;
}

/** 開會功能只給學生議會用：/council 直接到學生議會 */
function ToCouncil() {
  useEffect(() => navigate('/council/council', { replace: true }), []);
  return null;
}
