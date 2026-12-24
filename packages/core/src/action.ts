import { canonicalize } from './jcs';
import { signText, verifyText } from './keys';
import type { KeyPair } from './keys';

/**
 * 修改的裝置簽章。能不能做只看學校 Google 登入；簽章不決定權限，
 * 只寫進紀錄，事後證明這筆修改確實是那個帳號從那台裝置送出的（伺服器無法捏造）。
 */
export const ACTION_DOMAIN = 'bqsu/action/v1';

export interface SignedAction {
  /** 例：gov.appoint、notice.put */
  type: string;
  body: unknown;
  /** 裝置送出的時間（ISO） */
  at: string;
  /** 裝置鑰 id（ed25519:…），就是登入時登記的裝置代碼 */
  device: string;
  sig: string;
}

const payload = (a: Omit<SignedAction, 'sig'>) => canonicalize({ type: a.type, body: a.body, at: a.at, device: a.device });

export function signAction(type: string, body: unknown, key: KeyPair, at: string): SignedAction {
  const a = { type, body, at, device: key.id };
  return { ...a, sig: signText(ACTION_DOMAIN, payload(a), key) };
}

export function verifyActionSignature(a: SignedAction): boolean {
  try {
    return verifyText(ACTION_DOMAIN, payload(a), a.sig, a.device);
  } catch {
    return false;
  }
}
