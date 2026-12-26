import { orderedItems, ROSTER_PERSON } from '@bqsu/core';
import type { AgendaItem, CouncilMember, CouncilSettings, SectionId } from '@bqsu/core';

/**
 * 議事設定、名冊、議程的編輯動作（純函式，畫面只負責顯示與收集輸入）。
 * 改完的設定整份送給伺服器，由伺服器的 cleanSettings 再檢查一次。
 */

export const randomId = (n = 10) => {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
};

const EMAIL = /^[a-z0-9_.+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

export type Edit<T> = { ok: true; value: T } | { ok: false; problem: string };

/** 手動加入名冊：填學校帳號；姓名可以不填，本人登入後用 Google 帳號的名稱 */
export function addMember(s: CouncilSettings, input: { email: string; name?: string; grade?: string; party?: string }, id = randomId()): Edit<CouncilSettings> {
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email)) return { ok: false, problem: '請填正確的學校帳號（email）' };
  if (s.members.some((m) => m.email === email)) return { ok: false, problem: `${email} 已經在名冊上` };
  const member: CouncilMember = {
    person: `${ROSTER_PERSON}${id}`,
    name: (input.name ?? '').trim(),
    email,
    ...(input.grade?.trim() ? { grade: input.grade.trim() } : {}),
    ...(input.party ? { party: input.party } : {}),
    committees: [],
    convenes: [],
    roles: [],
    order: Math.max(0, ...s.members.map((m) => m.order)) + 1,
    source: 'manual',
  };
  return { ok: true, value: { ...s, members: [...s.members, member] } };
}

export function updateMember(s: CouncilSettings, person: string, patch: Partial<CouncilMember>): CouncilSettings {
  return {
    ...s,
    members: s.members.map((m) => {
      if (m.person !== person) return m;
      const next = { ...m, ...patch };
      // 召委一定要是那個委員會的委員
      next.convenes = next.convenes.filter((c) => next.committees.includes(c));
      if (!next.party) delete next.party;
      if (!next.grade) delete next.grade;
      return next;
    }),
  };
}

export const removeMember = (s: CouncilSettings, person: string): CouncilSettings => ({ ...s, members: s.members.filter((m) => m.person !== person) });

/** 簽到簿次序往前（-1）或往後（1）移一位，之後重新編號 1、2、3… */
export function moveMember(s: CouncilSettings, person: string, dir: -1 | 1): CouncilSettings {
  const list = [...s.members].sort((a, b) => a.order - b.order);
  const i = list.findIndex((m) => m.person === person);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return s;
  [list[i], list[j]] = [list[j], list[i]];
  return { ...s, members: list.map((m, k) => ({ ...m, order: k + 1 })) };
}

export function addParty(s: CouncilSettings, name: string): Edit<CouncilSettings> {
  const n = name.trim();
  if (!n) return { ok: false, problem: '請填黨團或政團名稱' };
  if (s.parties.some((p) => p.name === n)) return { ok: false, problem: `已經有「${n}」` };
  return { ok: true, value: { ...s, parties: [...s.parties, { id: randomId(6), name: n }] } };
}

/** 刪除黨團：名冊上這個黨團的人改成無黨團 */
export const removeParty = (s: CouncilSettings, id: string): CouncilSettings => ({
  ...s,
  parties: s.parties.filter((p) => p.id !== id),
  members: s.members.map((m) => (m.party === id ? (({ party: _p, ...rest }) => rest)(m) : m)),
});

/** 改黨團顏色；空字串是改回自動配色 */
export const setPartyColor = (s: CouncilSettings, id: string, color: string): CouncilSettings => ({
  ...s,
  parties: s.parties.map((p) => (p.id === id ? (color ? { ...p, color: color.toLowerCase() } : { id: p.id, name: p.name }) : p)),
});

export function addCommittee(s: CouncilSettings, name: string): Edit<CouncilSettings> {
  const n = name.trim();
  if (!n) return { ok: false, problem: '請填委員會名稱' };
  if (s.committees.some((c) => c.name === n)) return { ok: false, problem: `已經有「${n}」` };
  return { ok: true, value: { ...s, committees: [...s.committees, { id: randomId(6), name: n, kind: 'standing', conveners: 1 }] } };
}

/** 刪除委員會：名冊上的委員、召委一併拿掉 */
export const removeCommittee = (s: CouncilSettings, id: string): CouncilSettings => ({
  ...s,
  committees: s.committees.filter((c) => c.id !== id),
  members: s.members.map((m) => ({ ...m, committees: m.committees.filter((c) => c !== id), convenes: m.convenes.filter((c) => c !== id) })),
});

// ---------- 議程 ----------

export const blankItem = (section: SectionId, id = randomId(8)): AgendaItem => ({
  id,
  section,
  kind: section === 'report' ? 'report' : 'general',
  title: '',
  cosigners: [],
  explanation: '',
  reading: '',
  note: '',
  votes: [],
});

/** 議程依段落排好；同一段落裡往前或往後移一案 */
export function moveItem(items: AgendaItem[], id: string, dir: -1 | 1): AgendaItem[] {
  const list = orderedItems({ items });
  const i = list.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length || list[j].section !== list[i].section) return list;
  [list[i], list[j]] = [list[j], list[i]];
  return list;
}

export function removeItem(items: AgendaItem[], id: string): Edit<AgendaItem[]> {
  const item = items.find((x) => x.id === id);
  if (item?.votes.length) return { ok: false, problem: '這一案已經有表決紀錄，不能刪除' };
  return { ok: true, value: items.filter((x) => x.id !== id) };
}

/** 改段落時放到新段落的最後 */
export function updateItem(items: AgendaItem[], id: string, patch: Partial<AgendaItem>): AgendaItem[] {
  const old = items.find((x) => x.id === id);
  if (!old) return items;
  const next = { ...old, ...patch };
  if (!next.proposer) delete next.proposer;
  if (patch.section && patch.section !== old.section) return [...items.filter((x) => x.id !== id), next];
  return items.map((x) => (x.id === id ? next : x));
}

/** 送出議程：表決紀錄由伺服器沿用，不用送 */
export const itemsForSave = (items: AgendaItem[]) => orderedItems({ items }).map(({ votes: _v, ...x }) => x);
