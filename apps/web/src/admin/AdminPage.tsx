import { useShell } from '../shell/ShellContext';
import { useLoad } from '../council/hooks';
import { useAdminApi } from './api';
import type { GovMe, GovView } from './api';
import { AccountsTab } from './AccountsTab';
import { BackupTab } from './BackupTab';
import { SetupTab } from './SetupTab';
import { SiteTab } from './SiteTab';
import { StatusTab } from './StatusTab';

export interface AdminData {
  gov: GovView;
  me?: GovMe;
}

/**
 * 中央管理：系統狀態、啟用、登入名單、網站設定、整站備份。每個分頁只給有權限的人看（伺服器收到時會再檢查）。
 * 職務更動在人事模組。
 */
export function AdminPage({ tab }: { tab: string }) {
  const api = useAdminApi();
  const { access, auth } = useShell();
  const { data, error, setData, reload } = useLoad<AdminData>(async () => ({ gov: await api.gov(), me: auth?.token ? await api.me() : undefined }), [api, auth?.token]);
  if (error) return <p className="notice error">{error}</p>;
  if (!data) return <p className="muted">載入中…</p>;
  const active = data.gov.status === 'active';
  const setupAdmin = !!data.me?.setupAdmin;
  // 網站還沒啟用時沒有職位：登入名單與網站設定只給部署設定指定、可以發起啟用的帳號
  const canAccounts = active ? access.can('doc.send') || access.can('personnel.manage') || access.can('office.manage') : setupAdmin;
  const canSite = active ? access.tester : setupAdmin;
  const tabs = [
    { id: 'status', label: '系統狀態', path: '', show: true },
    { id: 'setup', label: '啟用', path: '/setup', show: true },
    { id: 'accounts', label: '登入名單', path: '/accounts', show: canAccounts },
    { id: 'site', label: '網站設定', path: '/site', show: canSite },
    { id: 'backup', label: '整站備份', path: '/backup', show: canSite },
  ].filter((t) => t.show);
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  return (
    <>
      <section className="card">
        <h1>中央管理</h1>
        <nav className="tabs">
          {tabs.map((t) => (
            <a key={t.id} href={`/admin${t.path}`} className={t.id === current.id ? 'tab current' : 'tab'}>
              {t.label}
              {t.id === 'setup' && data.me?.toConfirm && <span className="badge">待確認</span>}
            </a>
          ))}
        </nav>
      </section>
      {current.id === 'status' && <StatusTab data={data} />}
      {current.id === 'setup' && <SetupTab data={data} setData={setData} reload={reload} />}
      {current.id === 'accounts' && <AccountsTab />}
      {current.id === 'site' && <SiteTab />}
      {current.id === 'backup' && <BackupTab />}
    </>
  );
}
