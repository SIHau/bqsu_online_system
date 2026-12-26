import { memberName, NO_PARTY_COLOR, partyColor, sortedMembers } from '@bqsu/core';
import type { Choice, CouncilSettings, RollEntry, Sitting, Vote } from '@bqsu/core';

/**
 * 半圓座位圖：座位依黨團排成扇形（左到右），黨團顏色取議事設定（沒選的自動配色），
 * 從缺的座位排在最右邊。純計算，畫面在 Hemicycle.tsx。
 */

export interface SeatPos {
  x: number;
  y: number;
}

/**
 * 座位位置：圓心 (0,0)，半徑 0.4～1，y 向上為正；從左（角度 π）排到右（角度 0）。
 * 和舊系統的席次圖同一個排法：排數約為 √(席數/3)，每排席數依半徑比例（最大餘數法），
 * 座位大小取同排間距與排距的較小值。
 */
export function seatLayout(total: number): { seats: SeatPos[]; r: number } {
  if (total <= 0) return { seats: [], r: 0 };
  const rows = Math.max(1, Math.min(8, Math.round(Math.sqrt(total / 3))));
  const inner = rows === 1 ? 0.75 : 0.4;
  const radii = Array.from({ length: rows }, (_, i) => (rows === 1 ? inner : inner + ((1 - inner) * i) / (rows - 1)));
  const sum = radii.reduce((a, r) => a + r, 0);
  const exact = radii.map((r) => (total * r) / sum);
  const counts = exact.map(Math.floor);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; counts.reduce((a, n) => a + n, 0) < total; k++) counts[order[k % rows][1]] += 1;
  const seats: Array<SeatPos & { angle: number; ring: number }> = [];
  radii.forEach((r, ring) => {
    const n = counts[ring];
    for (let k = 0; k < n; k++) {
      const angle = n === 1 ? Math.PI / 2 : Math.PI - (Math.PI * k) / (n - 1);
      seats.push({ x: r * Math.cos(angle), y: r * Math.sin(angle), angle, ring });
    }
  });
  // 全部依角度由左到右排，同角度內圈在前：同一黨團才會成一個扇形
  seats.sort((a, b) => b.angle - a.angle || a.ring - b.ring);
  const rowGap = rows === 1 ? 0.5 : (1 - inner) / (rows - 1);
  const arcGap = Math.min(...radii.map((r, i) => (counts[i] > 1 ? (Math.PI * r) / (counts[i] - 1) : 1)));
  return { seats: seats.map(({ x, y }) => ({ x, y })), r: Math.min(0.08, 0.42 * Math.min(rowGap, arcGap)) };
}

export const seatPositions = (total: number) => seatLayout(total).seats;

export type SeatState = 'present' | 'proxy' | 'leave' | 'absent' | 'unknown';

export interface Seat extends SeatPos {
  /** 座位半徑（和座位位置同一個單位） */
  r: number;
  person?: string;
  name: string;
  party?: string;
  color: string;
  state: SeatState;
  /** 顯示中的記名表決，這個座位投了什麼 */
  choice?: Choice;
}

export const CHOICE_COLORS: Record<Choice, string> = { yes: '#2b8a3e', no: '#c92a2a', abstain: '#868e96' };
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
  const { seats: pos, r: size } = seatLayout(seatTotal(settings, s, roll));
  const named = vote && vote.method !== 'ballot';
  return pos.map((p, i) => {
    const r = people[i];
    if (!r) return { ...p, r: size, name: '從缺', color: NO_PARTY_COLOR, state: 'unknown' };
    const a = s.attendance[r.person];
    const here = (x?: string) => !!x && s.attendance[x]?.status === 'present';
    const state: SeatState = a?.status === 'present' ? 'present' : a?.status === 'leave' ? (here(a.proxy) ? 'proxy' : 'leave') : a?.status === 'absent' ? 'absent' : 'unknown';
    const choice = named ? vote.ballots[r.person]?.choice : undefined;
    return { ...p, r: size, person: r.person, name: r.name, ...(r.party ? { party: r.party } : {}), color: partyColor(settings, r.party), state, ...(choice ? { choice } : {}) };
  });
}

/** 議員名單用：全體議員（不分出缺席），依法定席次畫滿，名單不足的是從缺 */
export function rosterSeats(settings: CouncilSettings): Seat[] {
  const roll: RollEntry[] = sortedMembers(settings).map((m) => ({ person: m.person, name: memberName(m), titles: [], ...(m.party ? { party: m.party } : {}), order: m.order }));
  const attendance = Object.fromEntries(roll.map((r) => [r.person, { status: 'present' as const, at: '', by: '' }]));
  return seatsOf(settings, { kind: 'regular', attendance } as unknown as Sitting, roll);
}
