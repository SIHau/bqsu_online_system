/**
 * 這台裝置上的保存：裝置簽章鑰、登入的學校帳號、信任的 Google 公鑰存在 IndexedDB；
 * 「登入中」的 state 存在這個分頁的 sessionStorage。測試時換成記憶體版本。
 */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface TabStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
}

const DB_NAME = 'bqsu';
const STORE = 'kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function indexedDbStore(): KeyValueStore {
  let db: Promise<IDBDatabase> | undefined;
  const run = <T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> =>
    (db ??= openDb()).then(
      (d) =>
        new Promise<T>((resolve, reject) => {
          const req = op(d.transaction(STORE, mode).objectStore(STORE));
          req.onsuccess = () => resolve(req.result as T);
          req.onerror = () => reject(req.error);
        }),
    );
  return {
    get: (key) => run('readonly', (s) => s.get(key)),
    set: (key, value) => run('readwrite', (s) => s.put(value, key)),
    delete: (key) => run('readwrite', (s) => s.delete(key)),
  };
}

export function memoryStore(): KeyValueStore {
  const m = new Map<string, unknown>();
  return {
    get: async <T>(key: string) => m.get(key) as T | undefined,
    set: async (key, value) => void m.set(key, structuredClone(value)),
    delete: async (key) => void m.delete(key),
  };
}

/** 無痕模式等無法使用 sessionStorage 時，登入回來會因 state 不符要求重新登入，不會誤用 */
export function sessionTabStore(): TabStore {
  const safe = <T>(f: () => T, fallback: T) => {
    try {
      return f();
    } catch {
      return fallback;
    }
  };
  return {
    get: (k) => safe(() => sessionStorage.getItem(k), null),
    set: (k, v) => safe(() => sessionStorage.setItem(k, v), undefined),
    delete: (k) => safe(() => sessionStorage.removeItem(k), undefined),
  };
}

export function memoryTabStore(): TabStore {
  const m = new Map<string, string>();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), delete: (k) => void m.delete(k) };
}
