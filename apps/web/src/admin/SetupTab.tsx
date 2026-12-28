import { useState } from 'react';
import { GOV_RECORD_LABELS, TESTER_OFFICE, normEmail, officeLabel, withTesting } from '@bqsu/core';
import type { GovRecordType, Office, Policy, SetupHolder } from '@bqsu/core';
import { useBusy, useLoad } from '../council/hooks';
import { useShell } from '../shell/ShellContext';
import { dateValue, day, endOfDay, useAdminApi, when } from './api';
import type { GovLogEntry, GovView, HolderView } from './api';
import type { AdminData } from './AdminPage';

const OUTCOME: Record<string, string> = { rejected: '被退回', expired: '14 天沒全部確認，作廢', reset: '停用（封存）' };

/**
 * 啟用：部署設定指定的帳號送出名單就生效（使用者 2026-12-28）。
 * 2026-12-28 以前送出、還在等首長確認的舊名單，照當時的規則確認或退回。
 * 生效後可以調整測試階段、採用新的登入設定、在測試階段內停用。停用是封存，紀錄都留著。
 */
export function SetupTab({ data, setData, reload }: { data: AdminData; setData(d: AdminData): void; reload(): Promise<void> }) {
  const api = useAdminApi();
  const shell = useShell();
  const { gov, me } = data;
  const { busy, error, run } = useBusy();
  const act = (type: GovRecordType, body: Record<string, unknown> = {}, ask?: string) =>
    run(type, async () => {
      if (ask && !window.confirm(ask)) return;
      const r = await api.act(type, { epoch: gov.epoch, ...body });
      setData({ gov: r.gov, me: r.me });
      // 職位可能變了（生效、停用）：外殼重新問一次
      await shell.refresh();
    });

  if (gov.status === 'none')
    return (
      <>
        {me?.can.start ? (
          <SetupForm
            onSent={async () => {
              await reload();
              await shell.refresh();
            }}
          />
        ) : (
          <section className="card">
            <h2>網站還沒啟用</h2>
            <p>啟用之後，網站才會依名單上的職位決定誰能做什麼。只有系統設計者在部署設定（SETUP_ADMINS）指定的帳號可以發起啟用。</p>
            {!shell.auth?.token && <p className="muted">如果你是被指定的人，請先登入。</p>}
          </section>
        )}
        <History gov={gov} />
      </>
    );

  return (
    <>
      <section className="card">
        <h2>{gov.status === 'pending' ? '啟用名單：等待確認' : '啟用名單：已生效'}</h2>
        <p className="small muted">
          {gov.initiator?.name ?? '系統設計者'} 在 {when(gov.startedAt)} 送出
          {gov.status === 'pending' && <>，{when(gov.expiresAt)} 前沒有全部確認就作廢</>}
          {gov.status === 'active' && <>，{when(gov.activeAt)} 生效</>}。
        </p>
        {me?.toConfirm && <p className="notice warn">你在名單上，要由你確認這份名單。請看過每一位的職位與帳號都正確再按確認；有錯請退回並寫理由。</p>}
        <HolderTable gov={gov} />
        {error && <p className="notice error">{error}</p>}
        <div className="row">
          {me?.can.confirm && (
            <button className="primary" disabled={!!busy} onClick={() => void act('gov.setup.confirm', {}, '確認這份啟用名單？確認後不能撤回。')}>
              確認
            </button>
          )}
          {me?.can.reject && <Reject busy={!!busy} onReject={(reason) => void act('gov.setup.reject', { reason })} />}
        </div>
      </section>
      {gov.status === 'active' && gov.testing && <Testing gov={gov} canEdit={!!me?.can.testing} busy={!!busy} onSave={(until) => void act('gov.testing.set', { until })} />}
      {me?.can.adoptLogin && (
        <section className="card">
          <h2>登入設定換了</h2>
          <p>部署設定的 Google 用戶端或學校網域和啟用時記下的不同。確認是系統設計者換的之後按「採用」，不需要首長背書。</p>
          <p className="small muted">
            啟用時：…{gov.login?.clientId.slice(-24)}（{gov.login?.hostedDomains.join('、')}）；現在：…{shell.google?.clientIds[0].slice(-24)}（{shell.google?.hostedDomains.join('、')}）
          </p>
          <button className="primary" disabled={!!busy} onClick={() => void act('gov.login.adopt')}>
            採用新的登入設定
          </button>
        </section>
      )}
      {me?.can.reset && <Reset gov={gov} busy={!!busy} onReset={(reason) => void act('gov.setup.reset', reason ? { reason } : {}, gov.status === 'pending' ? '撤回這份啟用名單？' : '停用網站？網站會回到還沒啟用，所有職位失效；紀錄都會留著（封存）。')} />}
      <FullLog />
      <History gov={gov} />
    </>
  );
}

function HolderTable({ gov }: { gov: GovView }) {
  const label = (o: string) => (gov.policy ? officeLabel(gov.policy, o) : o);
  const status = (h: HolderView) => {
    const c = gov.confirmed.find((x) => x.office === h.office && x.email === h.email && x.name === h.name);
    if (c) return <span className="tag">已確認 {when(c.at)}</span>;
    if (gov.awaiting.some((x) => x.office === h.office && x.email === h.email && x.name === h.name)) return <span className="tag warn">{gov.status === 'pending' ? '等待確認' : ''}</span>;
    return null;
  };
  return (
    <table className="table">
      <thead>
        <tr>
          <th>職位</th>
          <th>姓名</th>
          <th>學校帳號</th>
          <th>任期到</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {gov.holders.map((h, i) => (
          <tr key={i}>
            <td>{label(h.office)}</td>
            <td>{h.name}</td>
            <td className="mono small">{h.email ?? '（登入後才看得到）'}</td>
            <td>{day(h.until)}</td>
            <td>{status(h)}</td>
          </tr>
        ))}
        {gov.policy?.offices
          .filter((o) => o.account && !o.abolished)
          .map((o) => (
            <tr key={o.id}>
              <td>{label(o.id)}</td>
              <td className="muted">機關帳號</td>
              <td className="mono small">{o.account}</td>
              <td></td>
              <td></td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}

function Reject({ busy, onReject }: { busy: boolean; onReject(reason: string): void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open) return <button onClick={() => setOpen(true)}>退回</button>;
  return (
    <div className="form grow">
      <label>
        退回的理由（名單會作廢，發起的人修改後重新送出）
        <textarea value={reason} maxLength={500} rows={3} onChange={(e) => setReason(e.target.value)} placeholder="例：議長的帳號填錯了，應該是 310002" />
      </label>
      <div className="row">
        <button className="primary" disabled={busy || !reason.trim()} onClick={() => onReject(reason.trim())}>
          送出退回
        </button>
        <button onClick={() => setOpen(false)}>取消</button>
      </div>
    </div>
  );
}

function Testing({ gov, canEdit, busy, onSave }: { gov: GovView; canEdit: boolean; busy: boolean; onSave(until: string): void }) {
  const [date, setDate] = useState(dateValue(gov.testing!.until));
  return (
    <section className="card">
      <h2>測試階段</h2>
      <p>
        {gov.testing!.active ? `進行中，到 ${day(gov.testing!.until)} 結束。` : `已在 ${day(gov.testing!.until)} 結束。`}
        測試階段內，測試人員有所有權限，可以停用網站重新啟用；時間一到自動結束，不用任何人簽署。
      </p>
      {canEdit && (
        <div className="row">
          <label>
            結束日
            <input type="date" value={date} min={dateValue(new Date().toISOString())} onChange={(e) => setDate(e.target.value)} />
          </label>
          <button className="primary" disabled={busy || !date || date === dateValue(gov.testing!.until)} onClick={() => onSave(endOfDay(date))}>
            儲存
          </button>
          <span className="small muted">可以延長或提早結束，不用首長背書；結束後就不能再調整。</span>
        </div>
      )}
    </section>
  );
}

function Reset({ gov, busy, onReset }: { gov: GovView; busy: boolean; onReset(reason: string): void }) {
  const [reason, setReason] = useState('');
  return (
    <details className="card">
      <summary>{gov.status === 'pending' ? '撤回這份名單' : '停用網站（封存）'}</summary>
      <p className="small">
        {gov.status === 'pending'
          ? '撤回後名單作廢，可以修改後重新送出。'
          : gov.testing?.active
            ? '停用後網站回到還沒啟用，所有職位都失效，要重新啟用。舊的紀錄不會刪除。'
            : `測試階段已經結束：要${(gov.policy?.resetBy ?? []).map((o) => (gov.policy ? officeLabel(gov.policy, o) : o)).join('、')}都在 7 天內按停用才會停用。停用後所有職位都失效，舊的紀錄不會刪除。`}
      </p>
      {!!gov.resetVotes?.length && (
        <p className="small">
          已經同意：{gov.resetVotes.map((v) => `${v.name ?? '（未填姓名）'}（${gov.policy ? officeLabel(gov.policy, v.office) : v.office}）`).join('、')}
        </p>
      )}
      <div className="form">
        <label>
          理由（選填）
          <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      <button className="danger" disabled={busy} onClick={() => onReset(reason.trim())}>
        {gov.status === 'pending' ? '撤回' : '停用'}
      </button>
    </details>
  );
}

function History({ gov }: { gov: GovView }) {
  if (!gov.history.length) return null;
  return (
    <section className="card">
      <h2>以前的啟用</h2>
      <ul className="list">
        {gov.history
          .slice()
          .reverse()
          .map((h) => (
            <li key={h.epoch} className="row">
              <span className="small mono">
                {day(h.startedAt)}–{day(h.endedAt)}
              </span>
              <span className="grow">
                第 {h.epoch} 次啟用{h.wasActive ? '（曾經生效）' : ''}：{OUTCOME[h.outcome]}
                {h.by?.name && `，${h.by.name}`}
                {h.reason && `：「${h.reason}」`}
              </span>
            </li>
          ))}
      </ul>
    </section>
  );
}

/** 完整紀錄（含裝置）：管理員、測試人員、機關首長 */
function FullLog() {
  const [open, setOpen] = useState(false);
  return (
    <details className="card" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>完整紀錄（含裝置）</summary>
      {open && <LogList />}
    </details>
  );
}

function LogList() {
  const api = useAdminApi();
  const { data, error } = useLoad<GovLogEntry[]>(() => api.log(), [api]);
  if (error) return <p className="notice">{error}</p>;
  if (!data) return <p className="muted">載入中…</p>;
  return (
    <ul className="list">
      {data
        .slice()
        .reverse()
        .map((r) => (
          <li key={r.n} className="row">
            <span className="small mono">{when(r.at)}</span>
            <span className="grow">
              {GOV_RECORD_LABELS[r.type as GovRecordType] ?? r.type}：{r.name ?? r.email}
              {typeof r.body.reason === 'string' && r.body.reason && `（${r.body.reason}）`}
            </span>
            <span className="small muted">{r.entry?.deviceLabel}</span>
          </li>
        ))}
    </ul>
  );
}

interface Row {
  key: number;
  office: string;
  email: string;
  name: string;
  /** yyyy-mm-dd */
  until: string;
}

const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('sv');
let nextKey = 1;

/** 發起啟用：照範本的機關與職位，用學校帳號 email 填名單。測試階段預設勾選（使用者 2026-12-28） */
function SetupForm({ onSent }: { onSent(): Promise<void> }) {
  const api = useAdminApi();
  const { data: template, error: loadError } = useLoad<Policy>(() => api.template(), [api]);
  // 登入過的帳號當作 email 的建議選項（不用先登入也能填）
  const { data: known } = useLoad(() => api.accounts(false).catch(() => ({ accounts: [] })), [api]);
  const [testing, setTesting] = useState(true);
  const [testUntil, setTestUntil] = useState(plusDays(90));
  const [rows, setRows] = useState<Row[]>();
  const { busy, error, run } = useBusy();
  if (loadError) return <p className="notice error">{loadError}</p>;
  if (!template) return <p className="muted">載入中…</p>;
  const policy = testing ? withTesting(template, endOfDay(testUntil)) : template;
  // 一開始每位首長各一列
  const list = rows ?? template.offices.filter((o) => o.head).map((o) => ({ key: nextKey++, office: o.id, email: '', name: '', until: '' }));
  const set = (key: number, patch: Partial<Row>) => setRows(list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = (office: string) => setRows([...list, { key: nextKey++, office, email: '', name: '', until: '' }]);
  const remove = (key: number) => setRows(list.filter((r) => r.key !== key));
  const offices = policy.offices.filter((o) => !o.abolished && !o.account && (testing || o.id !== TESTER_OFFICE));
  const used = list.filter((r) => offices.some((o) => o.id === r.office));
  const holders: SetupHolder[] = used
    .filter((r) => r.email.trim())
    .map((r) => ({ office: r.office, email: normEmail(r.email), ...(r.name.trim() ? { name: r.name.trim() } : {}), ...(r.until ? { until: endOfDay(r.until) } : {}) }));
  const heads = holders.filter((h) => policy.offices.find((o) => o.id === h.office)?.head).length;
  const send = () =>
    run('start', async () => {
      if (!window.confirm(`送出啟用名單（${holders.length} 人）？送出就立即生效，名單上的人從現在起擔任職位。${heads ? '' : '名單上沒有首長，之後要首長背書的任免只能由測試人員背書。'}`)) return;
      await api.start(policy, holders);
      await onSent();
    });
  const organs = policy.organs.filter((g) => offices.some((o) => o.organ === g.id));
  return (
    <section className="card">
      <datalist id="known-accounts">
        {known?.accounts.map((a) => (
          <option key={a.actor} value={a.email}>
            {a.name}
          </option>
        ))}
      </datalist>
      <h2>發起啟用</h2>
      <p>
        用學校帳號 email 指定每個職位的人，不用等他們先登入。名單不用填滿所有首長，但至少要有一位首長（沒有首長時是測試人員），之後的任免才有人能背書。
        送出就立即生效，不用首長確認。
      </p>
      <label className="check">
        <input type="checkbox" checked={testing} onChange={(e) => setTesting(e.target.checked)} />
        先進入測試階段：測試人員有所有權限，測試階段內可以停用重來
      </label>
      {testing && (
        <label>
          測試階段結束日{' '}
          <input type="date" value={testUntil} min={plusDays(1)} onChange={(e) => setTestUntil(e.target.value)} />
        </label>
      )}
      {organs.map((g) => (
        <div key={g.id} className="stack">
          <h3>{g.name}</h3>
          {offices
            .filter((o) => o.organ === g.id)
            .map((o) => (
              <OfficeRows key={o.id} policy={policy} office={o} rows={used.filter((r) => r.office === o.id)} set={set} add={add} remove={remove} />
            ))}
        </div>
      ))}
      {error && <p className="notice error">{error}</p>}
      <button className="primary" disabled={!!busy || !holders.length} onClick={() => void send()}>
        送出啟用名單（{holders.length} 人）
      </button>
      <p className="small muted">機關與職位照板中的組織章程範本；要調整職位或權限，啟用後在人事模組做職務更動。</p>
    </section>
  );
}

function OfficeRows({
  policy,
  office,
  rows,
  set,
  add,
  remove,
}: {
  policy: Policy;
  office: Office;
  rows: Row[];
  set(key: number, patch: Partial<Row>): void;
  add(office: string): void;
  remove(key: number): void;
}) {
  const full = office.seats !== undefined && rows.length >= office.seats;
  return (
    <div className="editor">
      <div className="row">
        <strong className="grow">
          {officeLabel(policy, office.id)}
          {office.head && <span className="tag">首長</span>}
          {office.tester && <span className="tag warn">測試人員</span>}
        </strong>
        <span className="small muted">{office.seats ? `${rows.length} / ${office.seats} 席` : `${rows.length} 人`}</span>
        <button disabled={full} onClick={() => add(office.id)}>
          ＋ 加一位
        </button>
      </div>
      {rows.map((r) => (
        <div key={r.key} className="row">
          <input className="grow" type="email" list="known-accounts" value={r.email} onChange={(e) => set(r.key, { email: e.target.value })} placeholder="學校帳號 email，例：310001@school.edu.tw" />
          <input value={r.name} maxLength={40} onChange={(e) => set(r.key, { name: e.target.value })} placeholder="姓名（選填）" />
          {(office.termRequired || r.until) && (
            <label className="small">
              任期到{office.termRequired && '（必填）'} <input type="date" value={r.until} onChange={(e) => set(r.key, { until: e.target.value })} />
            </label>
          )}
          <button onClick={() => remove(r.key)} aria-label="移除">
            移除
          </button>
        </div>
      ))}
    </div>
  );
}
