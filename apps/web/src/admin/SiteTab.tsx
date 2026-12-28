import { useState } from 'react';
import { FEATURES, SITE_RECORD_LABELS } from '@bqsu/core';
import type { GradeRule, SiteRecordType } from '@bqsu/core';
import { useBusy, useLoad } from '../council/hooks';
import { useShell } from '../shell/ShellContext';
import { SITE_TITLE } from '../site';
import { useAdminApi, when } from './api';

/**
 * 網站設定：網站標題、開放功能、學號格式。網站啟用後只有管理員與測試人員能改；每次修改都寫進紀錄。
 * 服務網址只從部署設定來，這裡不能改（使用者 2026-12-24）。
 */
export function SiteTab() {
  const shell = useShell();
  const api = useAdminApi();
  const log = useLoad(() => api.siteLog(), [api]);
  const { busy, error, run } = useBusy();
  const settings = shell.site?.settings;
  const [title, setTitle] = useState(settings?.title ?? '');
  const [open, setOpen] = useState<string[]>(settings?.open ?? []);
  const [pattern, setPattern] = useState(settings?.studentFormat.pattern ?? '');
  const [grades, setGrades] = useState<GradeRule[]>(settings?.studentFormat.grades ?? []);
  if (!settings) return <p className="notice error">讀不到網站設定，請重新整理。</p>;
  const save = (type: SiteRecordType, body: Record<string, unknown>) =>
    run(type, async () => {
      await api.siteAct(type, body);
      await shell.reloadSite();
      await log.reload();
    });
  const sameOpen = open.length === settings.open.length && open.every((f) => settings.open.includes(f));
  const sameFormat = pattern === settings.studentFormat.pattern && JSON.stringify(grades) === JSON.stringify(settings.studentFormat.grades);
  return (
    <>
      {error && <p className="notice error">{error}</p>}
      <section className="card">
        <h2>網站標題</h2>
        <div className="row">
          <input className="grow" value={title} maxLength={40} onChange={(e) => setTitle(e.target.value)} placeholder={SITE_TITLE} />
          <button className="primary" disabled={!!busy || title.trim() === settings.title} onClick={() => void save('site.title.set', { title })}>
            儲存
          </button>
        </div>
        <p className="small muted">空白時用部署設定的標題（{SITE_TITLE}）。</p>
      </section>

      <section className="card">
        <h2>開放功能</h2>
        <p className="small">還沒開放的功能，一般同學完全看不到；測試人員與管理員看得到、可以先試用。</p>
        {FEATURES.map((f) => (
          <label key={f.id} className="check">
            <input type="checkbox" checked={open.includes(f.id)} onChange={(e) => setOpen(e.target.checked ? [...open, f.id] : open.filter((x) => x !== f.id))} />
            <strong>{f.label}</strong> <span className="small muted">{f.hint}</span>
          </label>
        ))}
        <p className="small muted">線上選舉在另一個網站（vote.banqiaosu.org），不在這裡開關；投票期間的選舉不會被關掉。</p>
        <button className="primary" disabled={!!busy || sameOpen} onClick={() => void save('site.features.set', { open })}>
          儲存
        </button>
      </section>

      <section className="card">
        <h2>學號格式</h2>
        <p className="small">只有符合學號格式的學校帳號（和登記的機關帳號）可以登入。年級依學號開頭算，每學年換一次。</p>
        <div className="form">
          <label>
            學號格式（正規表示式，比對 @ 前面）
            <input className="mono" value={pattern} onChange={(e) => setPattern(e.target.value)} />
          </label>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>學號開頭</th>
              <th>年級</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {grades.map((g, i) => (
              <tr key={i}>
                <td>
                  <input className="mono" value={g.prefix} maxLength={10} onChange={(e) => setGrades(grades.map((x, j) => (j === i ? { ...x, prefix: e.target.value } : x)))} />
                </td>
                <td>
                  <input value={g.grade} maxLength={20} onChange={(e) => setGrades(grades.map((x, j) => (j === i ? { ...x, grade: e.target.value } : x)))} />
                </td>
                <td>
                  <button onClick={() => setGrades(grades.filter((_, j) => j !== i))}>移除</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row">
          <button onClick={() => setGrades([...grades, { prefix: '', grade: '' }])}>＋ 加一個年級</button>
          <button className="primary" disabled={!!busy || sameFormat} onClick={() => void save('site.student.set', { studentFormat: { pattern, grades } })}>
            儲存
          </button>
        </div>
        <p className="small muted">改了之後，同學下次登入時年級才會更新。</p>
      </section>

      <section className="card">
        <h2>修改紀錄</h2>
        {log.error && <p className="notice">{log.error}</p>}
        {log.data && !log.data.length && <p className="muted">還沒有修改過。</p>}
        <ul className="list">
          {log.data?.map((c) => (
            <li key={c.n} className="row">
              <span className="small mono">{when(c.at)}</span>
              <span className="grow">
                {SITE_RECORD_LABELS[c.type]}
                {c.type === 'site.title.set' && `：「${String(c.body.title ?? '').trim() || '（用部署設定的）'}」`}
                {c.type === 'site.features.set' && `：${(c.body.open as string[]).map((id) => FEATURES.find((f) => f.id === id)?.label ?? id).join('、') || '全部關閉'}`}
                ，{c.name ?? c.email}
              </span>
              <span className="small muted">{c.deviceLabel}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
