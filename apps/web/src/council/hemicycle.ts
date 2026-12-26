import { NO_PARTY_COLOR, partyColor } from '@bqsu/core';
import type { Choice, CouncilSettings, RollEntry, Sitting, Vote } from '@bqsu/core';

/**
 * 半圓座位圖：座位依黨團排成扇形（左到右），黨團顏色取議事設定（沒選的自動配色），
 * 從缺的座位排在最右邊。純計算，畫面在 Hemicycle.tsx。
 */

export interface SeatPos {
  x: number;
  y: number;
}

/** 座位位置：圓心 (0,0)，半徑 0.35～1，y 向上為正；從左（角度 π）排到右（角度 0） */
export function seatPositions(total: number): SeatPos[] {
  if (total <= 0) return [];
  const rows = Math.max(1, Math.min(8, Math.round(Math.sqrt(total / 3))));
  const radii = Array.from({ length: rows }, (_, i) => (rows === 1 ? 0.8 : 0.35 + (0.65 * i) / (rows - 1)));
  const sum = radii.reduce((a, r) => a + r, 0);
  // 每排的座位數依半徑比例分配，四捨五入的誤差補在最外排
  const counts = radii.map((r) => Math.max(1, Math.round((total * r) / sum)));
  let diff = total - counts.reduce((a, n) => a + n, 0);
  for (let i = rows - 1; diff !== 0; i = (i - 1 + rows) % rows) {
    if (diff > 0) (counts[i]++, diff--);
    else if (counts[i] > 1) (counts[i]--, diff++);
  }
  const seats: Array<SeatPos & { angle: number }> = [];
  radii.forEach((r, i) => {
    const n = counts[i];
    for (let k = 0; k < n; k++) {
      const angle = n === 1 ? Math.PI / 2 : Math.PI - (Math.PI * k) / (n - 1);
      seats.push({ x: r * Math.cos(angle), y: r * Math.sin(angle), angle });
    }
  });
  // 全部依角度由左到右排，同角度內圈在前：同一黨團才會成一個扇形
  return seats.sort((a, b) => b.angle - a.angle || Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y)).map(({ x, y }) => ({ x, y }));
}

export type SeatState = 'present' | 'proxy' | 'leave' | 'absent' | 'unknown';

export interface Seat extends SeatPos {
  person?: string;
  name: string;
  party?: string;
  color: string;
  state: SeatState;
  /** 顯示中的記名表決，這個座位投了什麼 */
  choice?: Choice;
}

export const CHOICE_COLORS: Record<Choice, string> = { yes: '#2b8a3e', no: '#c92a2a', abstain: '#f59f00' };
export const CHOICE_NAMES: Record<Choice, string> = { yes: '贊成', no: '反對', abstain: '棄權' };

/** 大會用法定席次（不足時用名單人數），委員會用名單人數 */
export function seatTotal(settings: Pick<CouncilSettings, 'seats' | 'seatsByGrade'>, s: Pick<Sitting, 'kind'>, roll: RollEntry[]): number {
  if (s.kind === 'committee') return roll.length;
  const seats = settings.seatsByGrade.length ? settings.seatsByGrade.reduce((a, g) => a + g.seats, 0) : settings.seats;
  return Math.max(seats, roll.length);
}

export function seatsOf(settings: CouncilSettings, s: Sitting, roll: RollEntry[], vote?: Vote): Seat[] {
  const partyRank = (p?: string) => {
    const i = settings.parties.findIndex((x) => x.id === p);
    return i < 0 ? settings.parties.length : i;
  };
  const people = [...roll].sort((a, b) => partyRank(a.party) - partyRank(b.party) || a.order - b.order);
  const pos = seatPositions(seatTotal(settings, s, roll));
  const named = vote && vote.method !== 'ballot';
  return pos.map((p, i) => {
    const r = people[i];
    if (!r) return { ...p, name: '從缺', color: NO_PARTY_COLOR, state: 'unknown' };
    const a = s.attendance[r.person];
    const here = (x?: string) => !!x && s.attendance[x]?.status === 'present';
    const state: SeatState = a?.status === 'present' ? 'present' : a?.status === 'leave' ? (here(a.proxy) ? 'proxy' : 'leave') : a?.status === 'absent' ? 'absent' : 'unknown';
    const choice = named ? vote.ballots[r.person]?.choice : undefined;
    return { ...p, person: r.person, name: r.name, ...(r.party ? { party: r.party } : {}), color: partyColor(settings, r.party), state, ...(choice ? { choice } : {}) };
  });
}
