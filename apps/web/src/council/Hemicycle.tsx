import type { CouncilSettings } from '@bqsu/core';
import { CHOICE_COLORS, CHOICE_NAMES } from './hemicycle';
import type { Seat } from './hemicycle';
import { PartyDot } from './PartyDot';

const STATE_NAMES = { present: '出席', proxy: '請假（委託代理）', leave: '請假', absent: '缺席', unknown: '未簽到' } as const;

/**
 * 半圓座位圖（和舊系統同樣的大小與畫法）：同黨團坐在一起，依黨團顏色上色，未出席的座位變淡；
 * 記名表決時依每位議員的選擇上色。從缺排在最右邊，畫虛線圈。big：投影畫面用的大尺寸。
 */
export function Hemicycle({ seats, settings, big, roster }: { seats: Seat[]; settings: Pick<CouncilSettings, 'parties'>; big?: boolean; roster?: boolean }) {
  if (!seats.length) return null;
  const r = seats[0].r;
  const pad = r + 0.02;
  const people = seats.filter((s) => s.person);
  const here = people.filter((s) => s.state === 'present' || s.state === 'proxy');
  const choices = seats.some((s) => s.choice);
  const used = settings.parties.filter((p) => people.some((s) => s.party === p.id));
  const noParty = people.filter((s) => !s.party);
  const vacant = seats.length - people.length;
  return (
    <figure className={big ? 'hemicycle big' : 'hemicycle'}>
      <svg viewBox={`${-1 - pad} ${-pad} ${2 + 2 * pad} ${1 + 2 * pad}`} role="img" aria-label="座位圖">
        {seats.map((s, i) => {
          const cx = s.x;
          const cy = 1 - s.y;
          if (!s.person)
            return (
              <circle key={i} cx={cx} cy={cy} r={r} className="hc-vacant">
                <title>從缺</title>
              </circle>
            );
          const away = s.state !== 'present' && s.state !== 'proxy';
          const fill = choices ? (s.choice ? CHOICE_COLORS[s.choice] : 'transparent') : s.color;
          return (
            <g key={i}>
              <circle cx={cx} cy={cy} r={r} fill={fill} className={choices && !s.choice ? 'hc-empty' : undefined} opacity={away ? 0.22 : 1}>
                <title>{`${s.name}・${STATE_NAMES[s.state]}${s.choice ? `・${CHOICE_NAMES[s.choice]}` : ''}`}</title>
              </circle>
              {s.state === 'proxy' && <circle cx={cx} cy={cy} r={r * 0.3} fill="#fff" />}
            </g>
          );
        })}
        <text x={0} y={1 + pad - 0.04} textAnchor="middle" className="hc-total">
          {choices ? `${people.filter((s) => s.choice).length} / ${here.length}` : roster ? `${people.length} / ${seats.length}` : `${here.length} / ${people.length}`}
        </text>
      </svg>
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
    </figure>
  );
}
