import type { Store } from './auth';

/** 測試與本機開發用 */
export function memoryStore(): Store & { size(): number } {
  const m = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => structuredClone(m.get(k)) as T | undefined,
    put: async (k, v) => void m.set(k, structuredClone(v)),
    delete: async (k) => m.delete(k),
    size: () => m.size,
  };
}
