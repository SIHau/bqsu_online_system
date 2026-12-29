import { useState } from 'react';
import { canManage, SITTING_KIND_NAMES, SITTING_STATUS_NAMES, sittingName } from '@bqsu/core';
import type { CouncilSettings, SittingKind } from '@bqsu/core';
import { navigate } from '../shell/navigate';
import { useShell } from '../shell/ShellContext';
import { CouncilError } from './api';
import type { OrganCouncil } from './api';
import { useBusy, useCouncilApi, useLoad } from './hooks';
import { RosterTab } from './RosterTab';
import { SettingsTab } from './SettingsTab';

const TABS = [
  { id: 'roster', label: '議員名單', path: '' },
  { id: 'sittings', label: '會議', path: '/sittings' },
  { id: 'settings', label: '議事設定', path: '/settings' },
] as const;

/** 一個機關的議事：議員名單（第一頁）、會議列表、議事設定 */
export function OrganPage({ organ, tab }: { organ: string; tab: string }) {
  const api = useCouncilApi();
  const { data, error, setData, reload } = useLoad(() => api.organ(organ), [api, organ]);
  const [personnel, setPersonnel] = useState<string>();
  if (error) return <p className="notice error">{error}</p>;
  if (!data) return <p className="muted">載入中…</p>;
  const { settings, canConvene } = data;

  /** 存議事設定：版本對不上（別人剛改過）時丟出錯誤，畫面提示重新載入 */
  const save = async (next: CouncilSettings) => {
    try {
      const { personnel: warn, ...saved } = await api.saveSettings(organ, settings.version, next);
      setPersonnel(warn);
      setData({ ...data, settings: saved });
    } catch (e) {
      if (e instanceof CouncilError && e.status === 409) throw new CouncilError('別人剛改過議事設定。請按「載入最新的內容」看過之後再改（你這次的修改沒有存）。', 409, e.latest);
      throw e;
    }
  };

  return (
    <>
      <section className="card">
        <h1>
          {settings.term}
          {settings.name}
        </h1>
        {personnel && <p className="notice warn small">{personnel}</p>}
        <nav className="tabs">
          {TABS.filter((t) => t.id !== 'settings' || canConvene).map((t) => (
            <a key={t.id} href={`/council/${organ}${t.path}`} className={t.id === tab ? 'tab current' : 'tab'}>
              {t.label}
            </a>
          ))}
        </nav>
      </section>
      {tab === 'sittings' && <SittingsTab organ={organ} data={data} />}
      {tab === 'roster' && <RosterTab settings={settings} canEdit={canConvene} save={save} reload={reload} />}
      {tab === 'settings' && (canConvene ? <SettingsTab settings={settings} save={save} reload={reload} /> : <p className="notice">只有這個機關可以建立會議的人能改議事設定。</p>)}
    </>
  );
}

function SittingsTab({ organ, data }: { organ: string; data: OrganCouncil }) {
  const { settings, sittings, canConvene, me } = data;
  const { auth } = useShell();
  const ctx = { actor: me ?? '', settings, canConvene };
  // 可以建立的會議種類：有「建立會議」權限的人全部；委員會召委只有自己的委員會
  const kinds = (['regular', 'extraordinary', 'committee'] as SittingKind[]).filter((k) => (k === 'committee' ? settings.committees.some((c) => canManage(ctx, k, c.id)) : canManage(ctx, k)));
  return (
    <>
      {auth?.token && kinds.length > 0 && <CreateSitting organ={organ} data={data} kinds={kinds} />}
      <section className="card">
        <h2>會議</h2>
        {!sittings.length && <p className="muted">還沒有會議。</p>}
        <ul className="list">
          {sittings.map((s) => (
            <li key={s.id} className="row">
              <span className="mono small">
                {s.date} {s.time}
              </span>
              <a className="grow" href={`/council/${organ}/sittings/${s.id}`}>
                {sittingName(settings, s)}
              </a>
              {s.practice && <span className="tag warn">測試</span>}
              <span className={s.status === 'cancelled' ? 'tag muted' : 'tag'}>{SITTING_STATUS_NAMES[s.status]}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function CreateSitting({ organ, data, kinds }: { organ: string; data: OrganCouncil; kinds: SittingKind[] }) {
  const api = useCouncilApi();
  const { settings, canConvene, me } = data;
  const [kind, setKind] = useState<SittingKind>(kinds[0]);
  const committees = settings.committees.filter((c) => canManage({ actor: me ?? '', settings, canConvene }, 'committee', c.id));
  const [committee, setCommittee] = useState(committees[0]?.id ?? '');
  const [date, setDate] = useState(today());
  const [time, setTime] = useState(settings.defaultTime);
  const [place, setPlace] = useState('');
  const [practice, setPractice] = useState(false);
  const { busy, error, run } = useBusy();
  const create = () =>
    run('create', async () => {
      const s = await api.createSitting(organ, { kind, ...(kind === 'committee' ? { committee } : {}), date, time, place, practice });
      navigate(`/council/${organ}/sittings/${s.id}`);
    });
  return (
    <details className="card">
      <summary>建立會議</summary>
      <div className="form">
        <label>
          種類
          <select value={kind} onChange={(e) => setKind(e.target.value as SittingKind)}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {SITTING_KIND_NAMES[k]}
              </option>
            ))}
          </select>
        </label>
        {kind === 'committee' && (
          <label>
            委員會
            <select value={committee} onChange={(e) => setCommittee(e.target.value)}>
              {committees.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          日期
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          時間
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label>
          地點
          <input value={place} onChange={(e) => setPlace(e.target.value)} placeholder="例：學生議會議場" />
        </label>
        <label className="check">
          <input type="checkbox" checked={practice} onChange={(e) => setPractice(e.target.checked)} />
          測試會議（只有相關人員看得到；不算正式紀錄，次數另外算）
        </label>
      </div>
      {error && <p className="notice error">{error}</p>}
      <p className="small muted">會議次數依同一屆、同一種類自動編號；建立後先是草稿，只有能管理的人看得到，公告後大家才看得到（測試會議只有應出席的議員、議事人員和有列席權限的人看得到）。</p>
      <button className="primary" disabled={!!busy || !date} onClick={() => void create()}>
        建立草稿
      </button>
    </details>
  );
}
