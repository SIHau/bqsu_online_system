import { useState } from 'react';
import { useBusy, useLoad } from '../council/hooks';
import { useShell } from '../shell/ShellContext';
import { useAdminApi, when } from './api';
import type { BackupFile, BackupSummary } from './api';

const STATUS = { none: '還沒啟用', pending: '啟用名單等待確認', active: '已啟用' };

/**
 * 整站備份：手動下載、手動還原（沒有定期自動備份，使用者 2026-12-28）。管理員與測試人員才看得到。
 * 還原前伺服器先檢查格式、雜湊與每筆裝置簽章，先顯示內容摘要，確認後才還原。
 */
export function BackupTab() {
  const api = useAdminApi();
  const shell = useShell();
  const log = useLoad(() => api.backupLog(), [api]);
  const { busy, error, setError, run } = useBusy();
  const [file, setFile] = useState<{ name: string; backup: BackupFile; summary: BackupSummary }>();
  const [done, setDone] = useState<string>();

  const download = () =>
    run('export', async () => {
      const backup = await api.backupExport();
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `整站備份-${new Date(backup.at).toLocaleDateString('sv')}.json`;
      a.click();
      URL.revokeObjectURL(url);
      await log.reload();
    });

  const pick = (f: File | undefined) =>
    run('check', async () => {
      setFile(undefined);
      setDone(undefined);
      if (!f) return;
      let backup: BackupFile;
      try {
        backup = JSON.parse(await f.text()) as BackupFile;
      } catch {
        setError('這個檔案不是 JSON，不是整站備份檔');
        return;
      }
      setFile({ name: f.name, backup, summary: await api.backupCheck(backup) });
    });

  const restore = () =>
    run('restore', async () => {
      if (!file) return;
      if (!window.confirm(`用 ${when(file.summary.at)} 的備份還原整個網站？現在的治理紀錄、網站設定、議事資料都會換成備份裡的內容。`)) return;
      await api.backupRestore(file.backup);
      setDone(`已用 ${when(file.summary.at)} 的備份還原。`);
      setFile(undefined);
      await shell.refresh();
      await log.reload();
    });

  return (
    <>
      <section className="card">
        <h2>下載整站備份</h2>
        <p>備份檔包含治理紀錄、網站設定、議事資料，以及每筆修改的裝置簽章。不含登入帳號與裝置，也不含選舉（選舉在另一個網站）。</p>
        <p className="small muted">網站不會自動備份，要記得定期下載，存在安全的地方。備份檔裡有名單上的學校帳號，不要公開。</p>
        <button className="primary" disabled={!!busy} onClick={() => void download()}>
          下載備份檔
        </button>
      </section>

      <section className="card">
        <h2>用備份還原</h2>
        <p>選一個備份檔，先看內容；確認後，網站上的治理紀錄、網站設定、議事資料會整個換成備份裡的內容。</p>
        <input type="file" accept=".json,application/json" disabled={!!busy} onChange={(e) => void pick(e.target.files?.[0])} />
        {error && <p className="notice error">{error}</p>}
        {done && <p className="notice">{done}</p>}
        {file && (
          <>
            <dl className="facts">
              <dt>備份時間</dt>
              <dd>
                {when(file.summary.at)}，{file.summary.by.name ?? file.summary.by.email}
                {file.summary.version?.sha && <span className="mono small">（版本 {file.summary.version.sha.slice(0, 7)}）</span>}
              </dd>
              <dt>網站</dt>
              <dd>
                {STATUS[file.summary.govStatus]}，治理紀錄 {file.summary.govRecords} 筆
              </dd>
              <dt>內容</dt>
              <dd>
                網站設定修改 {file.summary.siteChanges} 次、會議 {file.summary.sittings} 場
              </dd>
              <dt>檢查</dt>
              <dd>雜湊相符，{file.summary.signatures} 筆裝置簽章都對得上</dd>
            </dl>
            <button className="danger" disabled={!!busy} onClick={() => void restore()}>
              用這份備份還原
            </button>
          </>
        )}
      </section>

      <section className="card">
        <h2>備份紀錄</h2>
        {log.error && <p className="notice">{log.error}</p>}
        {log.data && !log.data.length && <p className="muted">還沒有下載或還原過。</p>}
        <ul className="list">
          {log.data?.map((l) => (
            <li key={l.n} className="row">
              <span className="small mono">{when(l.at)}</span>
              <span className="grow">
                {l.type === 'backup.export' ? '下載備份' : `還原（${when(l.backupAt)} 的備份）`}，{l.name ?? l.email}
              </span>
              <span className="small muted">{l.deviceLabel}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
