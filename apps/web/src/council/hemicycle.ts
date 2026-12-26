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

/**
 * 座位位置：圓心 (0,0)，半徑 0.35～1，y 向上為正；從左（角度 π）排到右（角度 0）。
 * 排數依座位數決定，讓排與排、座位與座位的間距差不多，座位排得密。
 */
export function seatLayout(total: number): { seats: SeatPos[]; r: number } {
  if (total <= 0) return { seats: [], r: 0.1 };
  // 排與排的間距和同一排座位的間距一樣：從一排開始加，直到坐得下
  const INNER = 0.35;
  let rows = 1;
  let radii = [0.7];
  let gap = total > 1 ? (Math.PI * 0.7) / (total - 1) : 0.3;
  let capacity = radii.map(() => total);
  if (total > 12) {
    for (rows = 2; rows <= 12; rows++) {
      gap = (1 - INNER) / (rows - 1);
      radii = Array.from({ length: rows }, (_, i) => INNER + gap * i);
      capacity = radii.map((r) => Math.floor((Math.PI * r) / gap) + 1);
      if (capacity.reduce((a, n) => a + n, 0) >= total) break;
    }
  }
  // 同一排座位的間距：在排距以內找最大、又坐得下的間距，各排就是平均排滿
  let seatGap = gap;
  if (rows > 1) {
    const fits = (g: number) => radii.reduce((a, r) => a + Math.floor((Math.PI * r) / g) + 1, 0) >= total;
    let lo = gap / 4;
    let hi = gap;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    seatGap = lo;
    capacity = radii.map((r) => Math.floor((Math.PI * r) / seatGap) + 1);
  }
  // 多出來的座位從內排拿掉
  const counts = [...capacity];
  let extra = counts.reduce((a, n) => a + n, 0) - total;
  for (let i = 0; extra > 0; i = (i + 1) % rows) if (counts[i] > 1) (counts[i]--, extra--);
  const seats: Array<SeatPos & { angle: number }> = [];
  radii.forEach((r, i) => {
    const n = counts[i];
    for (let k = 0; k < n; k++) {
      const angle = n === 1 ? Math.PI / 2 : Math.PI - (Math.PI * k) / (n - 1);
      seats.push({ x: r * Math.cos(angle), y: r * Math.sin(angle), angle });
    }
  });
  // 座位大小：相鄰座位之間只留一點縫
  const r = Math.min(0.13, 0.46 * Math.min(gap, seatGap));
  // 全部依角度由左到右排，同角度內圈在前：同一黨團才會成一個扇形
  return { seats: seats.sort((a, b) => b.angle - a.angle || Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y)).map(({ x, y }) => ({ x, y })), r };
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
