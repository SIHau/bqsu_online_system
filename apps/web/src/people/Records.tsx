import { day, when } from '../admin/api';
import { labelOf } from './PeoplePage';
import type { PeopleProps } from './PeoplePage';
import { nameOf } from './util';

interface Item {
  at: string;
  key: string;
  text: string;
  detail?: string;
}

const OUTCOME = { denied: '宣告不同意', withdrawn: '撤回', rejected: '拒絕背書', abolished: '職位裁撤，任免結束' } as const;

/**
 * 人事紀錄：只列有效的結果（就任、卸任、職務更動、沒生效就結束的任免），由伺服器的任期與職務更動整理出來。
 * 含裝置的完整紀錄在中央管理 → 啟用（管理員、測試人員、機關首長）。
 */
export function Records({ data }: PeopleProps) {
  const { gov } = data;
  const policy = gov.policy;
  const now = Date.now();
  const items: Item[] = [];
  for (const x of gov.personnel?.tenures ?? []) {
    const who = `${nameOf(x)}${x.email && x.name ? `（${x.email}）` : ''}`;
    const future = Date.parse(x.from) > now;
    items.push({
      at: x.from,
      key: `${x.id}:from`,
      text: `${who} ${future ? '將就任' : '就任'}${labelOf(policy, x.office)}`,
      detail: [x.id.startsWith('setup:') && '啟用名單', x.proxy && '代為登錄', x.until && `任期到 ${day(x.until)}`, x.basis && `依據：${x.basis}`].filter(Boolean).join('・'),
    });
    if (x.ended && Date.parse(x.ended.at) <= now) items.push({ at: x.ended.at, key: `${x.id}:end`, text: `${who} 卸任${labelOf(policy, x.office)}`, detail: x.ended.reason });
  }
  for (const d of gov.amend?.done ?? []) items.push({ at: d.at, key: `amend:${d.n}`, text: `職務更動：${d.changes.map((c) => c.text).join('；')}`, detail: `依據：${d.basis}・${d.by.name ?? ''}` });
  for (const c of gov.personnel?.closed ?? []) items.push({ at: c.at, key: `closed:${c.n}`, text: `第 ${c.n} 筆任免${OUTCOME[c.outcome]}`, detail: [c.by.name, c.reason].filter(Boolean).join('・') });
  for (const c of gov.amend?.closed ?? []) items.push({ at: c.at, key: `amend-closed:${c.n}`, text: `職務更動${c.outcome === 'rejected' ? '被拒絕背書' : '撤回'}`, detail: [c.by.name, c.reason].filter(Boolean).join('・') });
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <section className="card">
      <h2>人事紀錄</h2>
      {!items.length && <p className="muted">還沒有紀錄。</p>}
      <ul className="list">
        {items.map((i) => (
          <li key={i.key} className="row">
            <span className="small mono">{when(i.at)}</span>
            <span className="grow">
              {i.text}
              {i.detail && <div className="small muted">{i.detail}</div>}
            </span>
          </li>
        ))}
      </ul>
      <p className="small muted">含裝置的完整紀錄在中央管理 → 啟用，給管理員、測試人員與機關首長看。</p>
    </section>
  );
}
