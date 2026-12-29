import { useState } from 'react';
import { CHOICES, finalResult, itemLabel, quorumStatus, rollOf, sittingName, tally, VOTE_METHODS } from '@bqsu/core';
import { CHOICE_COLORS, CHOICE_NAMES, seatsOf } from './hemicycle';
import { Hemicycle, SeatList } from './Hemicycle';
import { useRoom } from './room';

type View = 'seats' | 'list';
const VIEW_KEY = 'bqsu.screen.view';

/** 上次選的畫面；只是這台裝置的方便設定，讀不到就用半圓圖 */
function savedView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'seats';
  } catch {
    return 'seats';
  }
}

/**
 * 投影畫面：給議場的大螢幕。不用登入（開放功能打開前只有測試人員看得到），只顯示公開的內容。
 * 跟著這個機關正在開的會走，或用 ?s=<會議> 指定。表決進行中只顯示投票進度，截止後才顯示票數。
 * 左邊可以切換半圓座位圖和議員名單。
 */
export function ScreenPage({ organ }: { organ: string }) {
  const id = new URLSearchParams(location.search).get('s') ?? undefined;
  const room = useRoom(organ, id);
  const [view, setView] = useState<View>(savedView);
  const choose = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // 不能存就只在這次有效
    }
  };
  const { data, sitting } = room;
  if (room.error && !data) return <p className="notice error">{room.error}</p>;
  if (!data || sitting === undefined) return <p className="muted">載入中…</p>;
  const { settings } = data;
  if (!sitting)
    return (
      <div className="screen">
        <h1>{settings.name}</h1>
        <p className="muted">目前沒有正在開的會。</p>
      </div>
    );
  const item = sitting.items.find((i) => i.id === sitting.current);
  const vote = item?.votes.at(-1);
  const roll = rollOf(settings, sitting);
  const q = quorumStatus(settings, sitting);
  const secret = vote ? VOTE_METHODS.find((m) => m.id === vote.method)!.secret : false;
  // 進行中的記名表決不在座位上顯示選擇，免得影響還沒投的人
  const showSeats = vote && vote.status !== 'open' ? vote : undefined;
  const seats = seatsOf(settings, sitting, roll, showSeats);
  const result = vote ? finalResult(vote) : undefined;
  const counts = result?.counts ?? (vote ? tally(vote) : undefined);
  return (
    <div className="screen">
      <header>
        <h1>{sittingName(settings, sitting)}</h1>
        <p>
          出席 {q.present}／{q.total}　法定人數 {q.need}
          {!q.ok && '（未達）'}
        </p>
      </header>
      <main>
        <div>
          <div className="segmented" role="group" aria-label="顯示方式">
            <button aria-pressed={view === 'seats'} onClick={() => choose('seats')}>
              座位圖
            </button>
            <button aria-pressed={view === 'list'} onClick={() => choose('list')}>
              議員名單
            </button>
          </div>
          {view === 'list' ? <SeatList seats={seats} settings={settings} order={roll.map((r) => r.person)} /> : <Hemicycle seats={seats} settings={settings} big />}
        </div>
        <aside>
          {item ? (
            <>
              <p className="muted">{itemLabel(sitting, item)}</p>
              <h2>{item.title}</h2>
              {vote && (
                <div className="screen-vote">
                  <p>
                    {VOTE_METHODS.find((m) => m.id === vote.method)!.name}　{vote.question}
                  </p>
                  {vote.status === 'open' ? (
                    <p className="big">表決中{vote.phone && !secret ? `：已投 ${Object.keys(vote.ballots).length}／${vote.eligible.length}` : ''}</p>
                  ) : (
                    counts &&
                    vote.method !== 'consent' && (
                      <p className="big tally">
                        {CHOICES.map((c) => (
                          <span key={c} style={{ color: CHOICE_COLORS[c] }}>
                            {CHOICE_NAMES[c]} {counts[c]}
                          </span>
                        ))}
                      </p>
                    )
                  )}
                  {result && <p className="result">{result.outcome === 'passed' ? '通過' : '不通過'}</p>}
                </div>
              )}
            </>
          ) : (
            <p className="muted">{sitting.status === 'open' ? '開會中' : sitting.date}</p>
          )}
        </aside>
      </main>
    </div>
  );
}
