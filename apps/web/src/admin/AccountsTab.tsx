import { useState } from 'react';
import { useBusy, useLoad } from '../council/hooks';
import { useAdminApi, when } from './api';

/**
 * 登入名單：登入過這個網站的帳號（任命、送公文時找人用）。
 * 看得到：有發文、任免或職務設定權限的人；匯出 CSV：能任免的人與管理員。一學年沒登入的預設不列出，但不刪除（使用者 2026-12-28）。
 */
export function AccountsTab() {
  const api = useAdminApi();
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const { data, error } = useLoad(() => api.accounts(all), [api, all]);
  const csv = useBusy();
  if (error) return <p className="notice error">{error}</p>;
  if (!data) return <p className="muted">載入中…</p>;
  const needle = q.trim().toLowerCase();
  const rows = needle ? data.accounts.filter((a) => [a.name, a.email, a.studentId, a.grade].some((v) => v?.toLowerCase().includes(needle))) : data.accounts;
  const download = () =>
    csv.run('csv', async () => {
      const blob = await api.accountsCsv(all);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `登入名單-${new Date().toLocaleDateString('sv')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });
  return (
    <section className="card">
      <h2>登入名單</h2>
      <div className="row">
        <input className="grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋姓名、帳號、學號、年級" />
        {data.canExport && (
          <button disabled={!!csv.busy} onClick={() => void download()}>
            匯出 CSV
          </button>
        )}
      </div>
      <label className="check">
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
        也列出一學年以上沒登入的帳號{!all && data.hidden > 0 && `（${data.hidden} 個）`}
      </label>
      {csv.error && <p className="notice error">{csv.error}</p>}
      <p className="small muted">
        共 {rows.length} 個帳號{needle && `（搜尋「${q.trim()}」）`}。
      </p>
      <table className="table">
        <thead>
          <tr>
            <th>姓名</th>
            <th>學校帳號</th>
            <th>學號／年級</th>
            <th>最近登入</th>
            <th>裝置</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.actor}>
              <td>{a.name}</td>
              <td className="mono small">{a.email}</td>
              <td>{a.kind === 'organ' ? <span className="tag">機關帳號</span> : [a.studentId, a.grade].filter(Boolean).join('　')}</td>
              <td className="small">{when(a.lastSeen)}</td>
              <td>{a.devices}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
