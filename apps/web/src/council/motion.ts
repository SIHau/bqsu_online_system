import { chineseNumber } from '@bqsu/core';
import type { AgendaItem, CouncilSettings } from '@bqsu/core';

/**
 * 議案關係文書（依學生議會樣張，和公文小幫手同一個格式）：
 * 頁首「學生議會第○屆」、標題「學生議會關係文書」、案由、說明（一、二、…）、提案人與連署人（每列四位）。
 */
export interface MotionDoc {
  header: string;
  title: string;
  subject: string;
  explanation: string[];
  proposer: string;
  /** 連署人，每列四位 */
  cosignerRows: string[][];
}

export function motionDoc(settings: Pick<CouncilSettings, 'name' | 'term'>, item: AgendaItem): MotionDoc {
  const lines = item.explanation
    .split('\n')
    .map((l) => l.trim().replace(/^[一二三四五六七八九十]+、/, ''))
    .filter(Boolean);
  const names = item.cosigners.map((c) => c.name);
  const rows: string[][] = [];
  for (let i = 0; i < names.length; i += 4) rows.push(names.slice(i, i + 4));
  return {
    header: `${settings.name}${settings.term || '第○屆'}`,
    title: `${settings.name}關係文書`,
    subject: item.title || '（請填寫案由）',
    explanation: lines.map((l, i) => `${chineseNumber(i + 1)}、${l}`),
    proposer: item.proposer?.name ?? '',
    cosignerRows: rows,
  };
}
