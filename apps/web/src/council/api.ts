import type { CouncilSettings, Sitting } from '@bqsu/core';
import { signChange } from '../auth';
import type { AuthState } from '../auth';

/**
 * 議事 API 的網頁端。網站是唯一的資料來源：網頁不在本機另存議事資料，每次都向伺服器讀。
 * 每個修改都帶登入憑證，另外附上這台裝置的簽章（伺服器存進紀錄當證據）。
 */

export interface SittingSummary {
  id: string;
  kind: Sitting['kind'];
  committee?: string;
  number: number;
  title: string;
  date: string;
  time: string;
  place: string;
  status: Sitting['status'];
  practice: boolean;
  term: string;
}

export interface OrganCouncil {
  settings: CouncilSettings;
  sittings: SittingSummary[];
  /** 可以改議事設定、建立會議 */
  canConvene: boolean;
  /** 我在議事裡的身分碼（名冊上用學校帳號加入的人是名冊上的那個） */
  me?: string;
}

export interface CouncilLogEntry {
  n: number;
  type: string;
  actor: string;
  name?: string;
  deviceLabel?: string;
  at: string;
}

/** 伺服器回的錯誤；409（別人剛改過）時 latest 是伺服器上最新的內容 */
export class CouncilError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly latest?: unknown,
  ) {
    super(message);
  }
}

export interface CouncilApi {
  organs(): Promise<Array<{ id: string; name: string }>>;
  organ(organ: string): Promise<OrganCouncil>;
  /** personnel：名冊存好了、但帶不進人事時的提醒 */
  saveSettings(organ: string, baseVersion: number, settings: CouncilSettings): Promise<CouncilSettings & { personnel?: string }>;
  createSitting(organ: string, body: { kind: Sitting['kind']; committee?: string; date: string; time?: string; place?: string; title?: string; practice?: boolean }): Promise<Sitting>;
  sitting(organ: string, id: string): Promise<Sitting>;
  /** 對一場會議做一個動作；撤銷草稿時回 null（草稿直接刪除） */
  act(organ: string, id: string, type: string, body?: Record<string, unknown>): Promise<Sitting | null>;
  log(organ: string, id: string): Promise<CouncilLogEntry[]>;
}

export interface ApiDeps {
  fetch?: typeof fetch;
  now?: () => number;
}

export function councilApi(auth: AuthState | undefined, deps: ApiDeps = {}): CouncilApi {
  const f = deps.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const now = deps.now ?? Date.now;
  const base = (organ: string) => `/api/council/${encodeURIComponent(organ)}`;

  async function call<T>(path: string, change?: { type: string; body: unknown }): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (auth?.token) headers.authorization = `Bearer ${auth.token}`;
    let init: RequestInit = { headers };
    if (change) {
      if (!auth?.token) throw new CouncilError('請先登入', 401);
      if (auth.offline) throw new CouncilError('目前連不上伺服器，不能修改', 0);
      init = { method: 'POST', headers, body: JSON.stringify({ action: signChange(auth, change.type, change.body, now()) }) };
    }
    let res: Response;
    try {
      res = await f(path, init);
    } catch {
      throw new CouncilError('連不上伺服器，請稍後再試', 0);
    }
    const body = (await res.json().catch(() => ({}))) as T & { error?: string; latest?: unknown };
    if (!res.ok) throw new CouncilError(body.error ?? `伺服器回應 ${res.status}`, res.status, body.latest);
    return body;
  }

  return {
    organs: async () => (await call<{ organs: Array<{ id: string; name: string }> }>('/api/council')).organs,
    organ: (organ) => call<OrganCouncil>(base(organ)),
    saveSettings: async (organ, baseVersion, settings) =>
      (({ settings, personnel }) => Object.assign(settings, personnel ? { personnel } : {}))(
        await call<{ settings: CouncilSettings; personnel?: string }>(`${base(organ)}/settings`, { type: 'council.settings.update', body: { baseVersion, settings } }),
      ),
    createSitting: async (organ, body) => (await call<{ sitting: Sitting }>(`${base(organ)}/sittings`, { type: 'council.sitting.create', body })).sitting,
    sitting: async (organ, id) => (await call<{ sitting: Sitting }>(`${base(organ)}/sittings/${encodeURIComponent(id)}`)).sitting,
    act: async (organ, id, type, body = {}) => {
      const r = await call<{ sitting?: Sitting; deleted?: boolean }>(`${base(organ)}/sittings/${encodeURIComponent(id)}`, { type, body: { ...body, sittingId: id } });
      return r.deleted ? null : r.sitting!;
    },
    log: async (organ, id) => (await call<{ log: CouncilLogEntry[] }>(`${base(organ)}/sittings/${encodeURIComponent(id)}/log`)).log,
  };
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
