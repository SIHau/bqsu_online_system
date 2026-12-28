import { useState } from 'react';
import { officeLabel, officeOf } from '@bqsu/core';
import type { Policy } from '@bqsu/core';
import { useLoad } from '../council/hooks';
import { useShell } from '../shell/ShellContext';
import { AccountsTab } from '../admin/AccountsTab';
import { useAdminApi } from '../admin/api';
import type { GovMe, GovView } from '../admin/api';
import { Overview } from './Overview';
import { Roster } from './Roster';
import { Actions } from './Actions';
import { Offices } from './Offices';
import { Records } from './Records';

export interface PeopleData {
  gov: GovView;
  me?: GovMe;
}

export interface PeopleProps {
  data: PeopleData;
  /** 送出一個治理動作，畫面換成伺服器回的新狀態 */
  act(type: string, body: Record<string, unknown>, ask?: string): Promise<boolean>;
  busy?: string;
  error?: string;
}

/** 職位名稱（含機關名）；policy 還沒載入時顯示代碼 */
export const labelOf = (policy: Policy | undefined, id: string) => (policy ? officeLabel(policy, id) : id);
export const organOfOffice = (policy: Policy | undefined, id: string) => (policy ? officeOf(policy, id)?.organ : undefined);

/**
 * 人事：總覽、名冊、任免、機關與職位、紀錄、登入名單（使用者 2026-12-28 決定，見人事討論文件第四節）。
 * 沒登入只看得到「名冊公開」的職位；沒有權限的按鈕不顯示。按鈕只照伺服器回的 /api/gov/me 顯示，伺服器收到時會再檢查一次。
 */
export function PeoplePage({ tab }: { tab: string }) {
  const api = useAdminApi();
  const shell = useShell();
  const { access, auth } = shell;
  const logged = !!auth?.token;
  const { data, error, setData } = useLoad<PeopleData>(async () => ({ gov: await api.gov(), me: logged ? await api.me() : undefined }), [api, logged]);
  const [busy, setBusy] = useState<string>();
  const [actError, setActError] = useState<string>();
  if (error) return <p className="notice error">{error}</p>;
  if (!data) return <p className="muted">載入中…</p>;
  if (data.gov.status !== 'active')
    return (
      <section className="card">
        <h1>人事</h1>
        <p>網站還沒啟用。啟用之後，這裡會列出各機關的職位與現任名單。</p>
        {access.staff && <a href="/admin/setup">到中央管理 → 啟用</a>}
      </section>
    );

  const act = async (type: string, body: Record<string, unknown>, ask?: string) => {
    if (ask && !window.confirm(ask)) return false;
    setBusy(type);
    setActError(undefined);
    try {
      const r = await api.act(type, body);
      setData({ gov: r.gov, me: r.me });
      // 我的職位可能變了：外殼重新問一次
      await shell.refresh();
      return true;
    } catch (e) {
      setActError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(undefined);
    }
  };

  const me = data.me;
  const p = me?.personnel;
  const todo = (p ? p.consent.length + p.countersign.length : 0) + (me?.amend?.countersign ? 1 : 0);
  const canActions = !!p && (p.appoint.length > 0 || p.dismiss.length > 0 || p.resign.length > 0 || p.rename.length > 0);
  const canAccounts = access.can('doc.send') || access.can('personnel.manage') || access.can('office.manage');
  const tabs = [
    { id: '', label: '總覽', show: logged },
    { id: 'roster', label: '名冊', show: true },
    { id: 'actions', label: '任免', show: canActions },
    { id: 'offices', label: '機關與職位', show: true },
    { id: 'records', label: '紀錄', show: logged },
    { id: 'accounts', label: '登入名單', show: logged && canAccounts },
  ].filter((t) => t.show);
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  const props: PeopleProps = { data, act, busy, error: actError };
  return (
    <>
      <section className="card">
        <h1>人事</h1>
        <nav className="tabs">
          {tabs.map((t) => (
            <a key={t.id} href={`/people${t.id ? `/${t.id}` : ''}`} className={t.id === current.id ? 'tab current' : 'tab'}>
              {t.label}
              {t.id === '' && todo > 0 && <span className="badge">{todo}</span>}
            </a>
          ))}
        </nav>
        {!logged && <p className="small muted">登入後可以看到完整名冊與人事紀錄；沒登入只列出公開的職位。</p>}
      </section>
      {current.id === '' && <Overview {...props} />}
      {current.id === 'roster' && <Roster {...props} />}
      {current.id === 'actions' && <Actions {...props} />}
      {current.id === 'offices' && <Offices {...props} />}
      {current.id === 'records' && <Records {...props} />}
      {current.id === 'accounts' && <AccountsTab />}
    </>
  );
}
