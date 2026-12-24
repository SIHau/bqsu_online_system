import { verifyActionSignature } from '@bqsu/core';
import type { SignedAction } from '@bqsu/core';
import { originOf } from './auth';
import type { Account, Device, Origin } from './auth';

/**
 * 寫入紀錄的共用格式。每個模組收到修改時：
 * 1. 用登入憑證確認是誰（authenticate）——這決定能不能做；
 * 2. 用 checkAction 確認裝置簽章屬於這次登入的那台裝置；
 * 3. 把 logEntry 的結果和資料一起存。事後拿紀錄裡的簽章重驗，就能證明是那個人從那台裝置改的。
 */

/** 裝置時間和伺服器差太多的修改不收（避免把舊的簽章拿來重送） */
export const ACTION_SKEW_MS = 10 * 60_000;

export interface LogEntry extends Origin {
  type: string;
  body: unknown;
  /** 裝置簽章，原樣保存 */
  action: SignedAction;
}

export function checkAction(me: { account: Account; device: Device }, a: unknown, expectedType: string, nowMs: number): { ok: true; action: SignedAction } | { ok: false; problem: string } {
  const x = a as Partial<SignedAction> | null;
  if (!x || typeof x !== 'object' || typeof x.type !== 'string' || typeof x.at !== 'string' || typeof x.device !== 'string' || typeof x.sig !== 'string') return { ok: false, problem: '缺少裝置簽章' };
  const action = x as SignedAction;
  if (action.type !== expectedType) return { ok: false, problem: '簽章的修改種類不符' };
  if (action.device !== me.device.id) return { ok: false, problem: '簽章不是這次登入的裝置' };
  const at = Date.parse(action.at);
  if (!Number.isFinite(at) || Math.abs(at - nowMs) > ACTION_SKEW_MS) return { ok: false, problem: '裝置時間不正確，請校正時間後再試' };
  if (!verifyActionSignature(action)) return { ok: false, problem: '裝置簽章無效' };
  return { ok: true, action };
}

export const logEntry = (me: { account: Account; device: Device }, action: SignedAction, nowMs: number): LogEntry => ({
  ...originOf(me, nowMs),
  type: action.type,
  body: action.body,
  action,
});

/** 事後查核：紀錄裡的簽章仍對得上紀錄寫的裝置與內容 */
export const verifyLogEntry = (e: LogEntry) => e.action.device === e.deviceId && e.action.type === e.type && verifyActionSignature(e.action);
