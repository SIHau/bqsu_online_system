import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { CouncilSettings } from '@bqsu/core';
import { CHOICE_COLORS, CHOICE_NAMES } from './hemicycle';
import type { Seat } from './hemicycle';
import { PartyDot } from './PartyDot';

const STATE_NAMES = { present: '出席', proxy: '請假（委託代理）', leave: '請假', absent: '缺席', unknown: '未簽到' } as const;

/**
 * 半圓座位圖（和舊系統同樣的大小與畫法）：同黨團坐在一起，依黨團顏色上色，未出席的座位變淡；
 * 記名表決時依每位議員的選擇上色。從缺排在最右邊，畫虛線圈。big：投影畫面用的大尺寸。
 * 滑鼠移到座位上顯示議員姓名；手機輕觸座位顯示，再點一次或點別的地方收起來。
 */
export function Hemicycle({ seats, settings, big, roster }: { seats: Seat[]; settings: Pick<CouncilSettings, 'parties'>; big?: boolean; roster?: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const plot = useRef<SVGSVGElement>(null);
  const open = active !== null;
  // 點座位以外的地方就收起來
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest('.hc-seat') && plot.current?.contains(e.target))) setActive(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  if (!seats.length) return null;
  const seatEvents = (i: number) => ({
    onPointerEnter: (e: PointerEvent) => e.pointerType === 'mouse' && setActive(i),
    onPointerLeave: (e: PointerEvent) => e.pointerType === 'mouse' && setActive(null),
    onPointerUp: (e: PointerEvent) => e.pointerType !== 'mouse' && setActive((now) => (now === i ? null : i)),
  });
  const r = seats[0].r;
  const pad = r + 0.02;
  const people = seats.filter((s) => s.person);
  const here = people.filter((s) => s.state === 'present' || s.state === 'proxy');
  const choices = seats.some((s) => s.choice);
  const partyName = (s: Seat) => settings.parties.find((p) => p.id === s.party)?.name ?? '無黨團';
  const detail = (s: Seat) => (s.person ? [partyName(s), ...(roster ? [] : [STATE_NAMES[s.state]]), ...(s.choice ? [CHOICE_NAMES[s.choice]] : [])].join('・') : '');
  const tip = active === null ? undefined : seats[active];
  const tipLeft = tip ? ((tip.x + 1 + pad) / (2 + 2 * pad)) * 100 : 0;
  return (
    <figure className={big ? 'hemicycle big' : 'hemicycle'}>
      <div className="hc-plot">
        <svg ref={plot} viewBox={`${-1 - pad} ${-pad} ${2 + 2 * pad} ${1 + 2 * pad}`} role="group" aria-label="座位圖">
          {seats.map((s, i) => {
            const cx = s.x;
            const cy = 1 - s.y;
            if (!s.person)
              return (
                <circle key={i} cx={cx} cy={cy} r={r} className="hc-seat hc-vacant" role="img" aria-label="從缺" {...seatEvents(i)} />
              );
            const away = s.state !== 'present' && s.state !== 'proxy';
            const fill = choices ? (s.choice ? CHOICE_COLORS[s.choice] : 'transparent') : s.color;
            return (
              <g key={i} className="hc-seat" role="img" aria-label={`${s.name}・${detail(s)}`} {...seatEvents(i)}>
                <circle cx={cx} cy={cy} r={r} fill={fill} className={choices && !s.choice ? 'hc-empty' : undefined} opacity={away ? 0.22 : 1} />
                {s.state === 'proxy' && <circle cx={cx} cy={cy} r={r * 0.3} fill="#fff" />}
                {i === active && <circle cx={cx} cy={cy} r={r * 1.08} className="hc-ring" />}
              </g>
            );
          })}
          <text x={0} y={1 + pad - 0.04} textAnchor="middle" className="hc-total">
            {choices ? `${people.filter((s) => s.choice).length} / ${here.length}` : roster ? `${people.length} / ${seats.length}` : `${here.length} / ${people.length}`}
          </text>
        </svg>
        {tip && (
          <div className="hc-tip" style={{ left: `${tipLeft}%`, top: `${((1 - tip.y - r + pad) / (1 + 2 * pad)) * 100}%`, transform: `translate(-${tipLeft}%, calc(-100% - 6px))` }}>
            <strong>{tip.name}</strong>
            {tip.person && <span>{detail(tip)}</span>}
          </div>
        )}
      </div>
      <SeatLegend seats={seats} settings={settings} roster={roster} />
    </figure>
  );
}

/** 座位圖和議員名單共用的圖例：表決時是各選擇的人數，平常是各黨團的出席人數 */
function SeatLegend({ seats, settings, roster }: { seats: Seat[]; settings: Pick<CouncilSettings, 'parties'>; roster?: boolean }) {
  const people = seats.filter((s) => s.person);
  const choices = seats.some((s) => s.choice);
  const used = settings.parties.filter((p) => people.some((s) => s.party === p.id));
  const noParty = people.filter((s) => !s.party);
  const vacant = seats.length - people.length;
  return (
    <figcaption>
      <ul className="hc-legend">
        {choices
          ? (['yes', 'no', 'abstain'] as const).map((c) => (
              <li key={c}>
                <span className="hc-key" style={{ background: CHOICE_COLORS[c] }} />
                {CHOICE_NAMES[c]} {seats.filter((s) => s.choice === c).length}
              </li>
            ))
          : [
              ...used.map((p) => (
                <li key={p.id}>
                  <PartyDot settings={settings} party={p.id} /> {p.name} {roster ? '' : `${people.filter((s) => s.party === p.id && (s.state === 'present' || s.state === 'proxy')).length}/`}{people.filter((s) => s.party === p.id).length}
                </li>
              )),
              noParty.length > 0 && (
                <li key="none">
                  <PartyDot settings={settings} /> 無黨團 {roster ? '' : `${noParty.filter((s) => s.state === 'present' || s.state === 'proxy').length}/`}{noParty.length}
                </li>
              ),
            ]}
        {vacant > 0 && (
          <li>
            <span className="hc-key hc-key-vacant" />
            從缺 {vacant}
          </li>
        )}
        {!choices && !roster && <li className="muted">淡色：未出席；白點：委託代理</li>}
      </ul>
    </figcaption>
  );
}

/**
 * 議員名單（像立法院的表決看板）：每位議員一格，依簽到簿次序編號。
 * 平常顯示黨團與出缺席，記名表決截止後依每位議員的選擇整格上色。
 */
export function SeatList({ seats, settings, order }: { seats: Seat[]; settings: Pick<CouncilSettings, 'parties'>; order: string[] }) {
  const at = new Map(order.map((person, i) => [person, i]));
  const people = seats.filter((s) => s.person).sort((a, b) => at.get(a.person!)! - at.get(b.person!)!);
  const choices = people.some((s) => s.choice);
  return (
    <figure className="hemicycle big">
      <ol className="seat-list">
        {people.map((s, i) => {
          const away = s.state !== 'present' && s.state !== 'proxy';
          return (
            <li key={s.person} className={away && !s.choice ? 'away' : undefined} style={s.choice ? { background: CHOICE_COLORS[s.choice], borderColor: CHOICE_COLORS[s.choice], color: '#fff' } : undefined}>
              <span className="seat-no">{i + 1}</span>
              <strong>{s.name}</strong>
              <span className="seat-note">
                <span className="dot" style={{ background: s.color }} />
                {s.choice ? CHOICE_NAMES[s.choice] : choices && !away ? '未投票' : STATE_NAMES[s.state]}
              </span>
            </li>
          );
        })}
      </ol>
      <SeatLegend seats={seats} settings={settings} />
    </figure>
  );
}
