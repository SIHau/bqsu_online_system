import type { CouncilSettings } from '@bqsu/core';
import { CHOICE_COLORS, CHOICE_NAMES } from './hemicycle';
import type { Seat } from './hemicycle';
import { PartyDot } from './PartyDot';

const STATE_NAMES = { present: '出席', proxy: '請假（委託代理）', leave: '請假', absent: '缺席', unknown: '' } as const;

/** 半圓座位圖。showChoices：顯示記名表決每個座位的選擇 */
export function Hemicycle({ seats, settings, legend = true }: { seats: Seat[]; settings: Pick<CouncilSettings, 'parties'>; legend?: boolean }) {
  const r = seats[0]?.r ?? 0.1;
  const used = settings.parties.filter((p) => seats.some((s) => s.party === p.id));
  const noParty = seats.some((s) => s.person && !s.party);
  const choices = seats.some((s) => s.choice);
  return (
    <figure className="hemicycle">
      <svg viewBox={`${-1 - r * 1.2} ${-r * 1.2} ${2 + r * 2.4} ${1 + r * 2.4}`} role="img" aria-label="座位圖">
        {seats.map((s, i) => {
          const cx = s.x;
          const cy = 1 - s.y;
          const title = s.person ? `${s.name}${STATE_NAMES[s.state] ? `（${STATE_NAMES[s.state]}）` : ''}${s.choice ? `：${CHOICE_NAMES[s.choice]}` : ''}` : '從缺';
          if (!s.person) return <circle key={i} cx={cx} cy={cy} r={r} fill="#f1f3f5" stroke="#ced4da" strokeWidth={r * 0.12} strokeDasharray={`${r * 0.35} ${r * 0.25}`}><title>{title}</title></circle>;
          if (s.choice)
            return (
              <circle key={i} cx={cx} cy={cy} r={r} fill={CHOICE_COLORS[s.choice]} stroke={s.color} strokeWidth={r * 0.22}>
                <title>{title}</title>
              </circle>
            );
          const faded = s.state === 'absent' || s.state === 'unknown';
          return (
            <g key={i}>
              <circle cx={cx} cy={cy} r={r} fill={s.state === 'leave' ? '#fff' : s.color} fillOpacity={faded ? 0.25 : 1} stroke={s.color} strokeWidth={r * 0.16}>
                <title>{title}</title>
              </circle>
              {s.state === 'proxy' && <circle cx={cx} cy={cy} r={r * 0.35} fill="#fff" />}
            </g>
          );
        })}
      </svg>
      {legend && (
        <figcaption className="chips small">
          {used.map((p) => (
            <span key={p.id} className="chip">
              <PartyDot settings={settings} party={p.id} /> {p.name} {seats.filter((s) => s.party === p.id).length}
            </span>
          ))}
          {noParty && (
            <span className="chip">
              <PartyDot settings={settings} /> 無黨團 {seats.filter((s) => s.person && !s.party).length}
            </span>
          )}
          {seats.some((s) => !s.person) && <span className="chip">從缺 {seats.filter((s) => !s.person).length}</span>}
          {choices &&
            (['yes', 'no', 'abstain'] as const).map((c) => (
              <span key={c} className="chip">
                <span className="dot" style={{ background: CHOICE_COLORS[c] }} /> {CHOICE_NAMES[c]} {seats.filter((s) => s.choice === c).length}
              </span>
            ))}
        </figcaption>
      )}
    </figure>
  );
}
