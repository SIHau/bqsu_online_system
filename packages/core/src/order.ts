import { effectiveTime } from './event';
import type { SignedEvent } from './event';

/** 依 prev 的 hash 鏈結做拓撲排序，同一層依事件時間、再依 id 排，讓任何到達順序都推出同一個結果。 */
export function orderEvents(byId: Map<string, SignedEvent>): string[] {
  const order: string[] = [];
  const done = new Set<string>();
  const pending = new Set(byId.keys());
  while (pending.size) {
    const ready = [...pending].filter((id) => byId.get(id)!.prev.every((p) => done.has(p) || !byId.has(p)));
    if (!ready.length) break; // 依 hash 鏈結理論上不會有循環
    ready.sort((a, b) => {
      // 時間可能帶不同時區，換成毫秒再比較；無法解析的排最後
      const ta = Date.parse(effectiveTime(byId.get(a)!)) || Infinity;
      const tb = Date.parse(effectiveTime(byId.get(b)!)) || Infinity;
      return ta < tb ? -1 : ta > tb ? 1 : a < b ? -1 : 1;
    });
    const id = ready[0];
    order.push(id);
    done.add(id);
    pending.delete(id);
  }
  return order;
}
