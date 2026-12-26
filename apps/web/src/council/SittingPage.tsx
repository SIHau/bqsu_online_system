import { useEffect, useState } from 'react';
import {
  canManage,
  canOperate,
  chairOf,
  finalResult,
  ITEM_KINDS,
  itemLabel,
  memberName,
  orderedItems,
  quorumOf,
  READINGS,
  rollOf,
  SECTIONS,
  SITTING_STATUS_NAMES,
  sittingName,
  sortedMembers,
} from '@bqsu/core';
import type { AgendaItem, CouncilSettings, ItemKind, Proposer, Reading, SectionId, Sitting } from '@bqsu/core';
import { navigate } from '../shell/navigate';
import { CouncilError } from './api';
import type { CouncilLogEntry } from './api';
import { blankItem, itemsForSave, moveItem, removeItem, updateItem } from './edit';
import { useBusy, useCouncilApi, useLoad } from './hooks';
import { PartyDot } from './PartyDot';

const when = (iso: string) => new Date(iso).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' });

/** 一場會議：基本資料、議程、出席名單；能管理的人可以編輯、公告、撤銷 */
export function SittingPage({ organ, id }: { organ: string; id: string }) {
  const api = useCouncilApi();
  const { data, error } = useLoad(async () => {
    const [o, s] = await Promise.all([api.organ(organ), api.sitting(organ, id)]);
    return { ...o, sitting: s };
  }, [api, organ, id]);
  const [sitting, setSitting] = useState<Sitting>();
  useEffect(() => setSitting(data?.sitting), [data]);
  const [editing, setEditing] = useState(false);
  const { busy, error: actError, run } = useBusy();
  if (error) return <p className="notice error">{error}</p>;
  if (!data || !sitting) return <p className="muted">載入中…</p>;
  const { settings, canConvene, me } = data;
  const manage = canManage({ actor: me ?? '', settings, canConvene }, sitting.kind, sitting.committee);
  const editable = manage && sitting.status !== 'closed' && sitting.status !== 'cancelled';
  const operate = canOperate({ actor: me ?? '', settings, canConvene }, sitting);
  const nameOf = (p: string) => {
    const m = settings.members.find((x) => x.person === p) ?? sitting.roll.find((x) => x.person === p);
    return m ? memberName(m) : p ? '（不在名冊上）' : '';
  };
  const act = (type: string, body: Record<string, unknown> = {}) =>
    run(type, async () => {
      const next = await api.act(organ, sitting.id, type, body);
      if (!next) return navigate(`/council/${organ}/sittings`);
      setSitting(next);
    });
  const roll = rollOf(settings, sitting);

  return (
    <>
      <section className="card">
        <p className="small muted">
          <a href="/council">議事</a> › <a href={`/council/${organ}/sittings`}>{settings.name}的會議</a>
        </p>
        <h1>{sittingName(settings, sitting)}</h1>
        <div className="row">
          <span className={sitting.status === 'cancelled' ? 'tag muted' : 'tag'}>{SITTING_STATUS_NAMES[sitting.status]}</span>
          {sitting.practice && <span className="tag warn">練習會議</span>}
        </div>
        <dl className="facts">
          <dt>時間</dt>
          <dd>
            {sitting.date} {sitting.time}
          </dd>
          <dt>地點</dt>
          <dd>{sitting.place || '—'}</dd>
          <dt>主席</dt>
          <dd>{nameOf(chairOf(settings, sitting)) || '—'}</dd>
          <dt>紀錄</dt>
          <dd>{nameOf(sitting.recorder) || '—'}</dd>
          {sitting.observers && (
            <>
              <dt>列席</dt>
              <dd>{sitting.observers}</dd>
            </>
          )}
        </dl>
        {actError && <p className="notice error">{actError}</p>}
        <div className="row">
          {operate && sitting.status !== 'cancelled' && sitting.status !== 'draft' && (
            <a className="button primary" href={`/council/${organ}/sittings/${sitting.id}/live`}>
              {sitting.status === 'closed' ? '開會紀錄與更正' : '開會畫面'}
            </a>
          )}
          {(sitting.status === 'open' || sitting.status === 'closed') && (
            <a className="button" href={`/screen/${organ}?s=${sitting.id}`} target="_blank" rel="noreferrer">
              投影畫面
            </a>
          )}
        </div>
        {manage && (
          <div className="row">
            {editable && !editing && <button onClick={() => setEditing(true)}>編輯會議與議程</button>}
            {sitting.status === 'draft' && (
              <button className="primary" disabled={!!busy || editing} onClick={() => confirm('公告後所有人都看得到這場會議與議程。確定公告？') && void act('council.sitting.publish')}>
                公告
              </button>
            )}
            {(sitting.status === 'draft' || sitting.status === 'published') && (
              <button
                className="danger"
                disabled={!!busy || editing}
                onClick={() => confirm(sitting.status === 'draft' ? '草稿會直接刪除。確定？' : '撤銷後這場會議標示為「已撤銷」，不能再開。確定？') && void act('council.sitting.cancel')}
              >
                {sitting.status === 'draft' ? '刪除草稿' : '撤銷會議'}
              </button>
            )}
          </div>
        )}
        {sitting.status === 'draft' && <p className="small muted">草稿只有能管理這場會議的人看得到。</p>}
      </section>

      {editing ? (
        <SittingEditor organ={organ} settings={settings} sitting={sitting} onSaved={(s) => (setSitting(s), setEditing(false))} onCancel={() => setEditing(false)} onLatest={setSitting} />
      ) : (
        <Agenda organ={organ} settings={settings} sitting={sitting} />
      )}

      <section className="card">
        <h2>
          {sitting.status === 'draft' || sitting.status === 'published' ? '應出席（依目前名冊）' : '出席名單'}（{roll.length} 人）
        </h2>
        <p className="small muted">
          法定人數 {quorumOf(settings, sitting.kind, roll.length)} 人（{settings.quorum[sitting.kind].basis || '依議事設定'}）。開會時名單凍結，之後名冊變動不影響這場的紀錄。
        </p>
        <ul className="chips">
          {roll.map((r) => (
            <li key={r.person} className="chip">
              <PartyDot settings={settings} party={r.party} /> {r.name}
              {r.titles.length > 0 && <span className="small muted">　{r.titles.join('、')}</span>}
            </li>
          ))}
        </ul>
      </section>

      <SittingLog organ={organ} id={sitting.id} version={sitting.version} />
    </>
  );
}

function proposerText(p?: Proposer) {
  return p ? p.name : '';
}

function Agenda({ organ, settings, sitting }: { organ: string; settings: CouncilSettings; sitting: Sitting }) {
  const items = orderedItems(sitting);
  return (
    <section className="card">
      <h2>議程</h2>
      {!items.length && <p className="muted">還沒有議案。</p>}
      {SECTIONS.map((sec) => {
        const list = items.filter((i) => i.section === sec.id);
        if (!list.length) return null;
        return (
          <div key={sec.id} className="agenda-section">
            <h3>{sec.name}</h3>
            {list.map((item) => (
              <article key={item.id} className="agenda-item">
                <p className="small muted">
                  {itemLabel(sitting, item)}　{ITEM_KINDS.find((k) => k.id === item.kind)?.name}
                  {item.reading && `　${item.reading}`}
                  {item.kind !== 'report' && (
                    <>
                      　<a href={`/council/${organ}/sittings/${sitting.id}/doc/${item.id}`}>關係文書</a>
                    </>
                  )}
                </p>
                <p>
                  <strong>案由：</strong>
                  {item.title || '（未填）'}
                </p>
                {item.proposer && (
                  <p className="small">
                    提案人：{proposerText(item.proposer)}
                    {item.cosigners.length > 0 && `　連署人：${item.cosigners.map((c) => c.name).join('、')}`}
                  </p>
                )}
                {item.explanation && (
                  <ol className="small">
                    {item.explanation
                      .split('\n')
                      .filter((l) => l.trim())
                      .map((l, i) => (
                        <li key={i}>{l}</li>
                      ))}
                  </ol>
                )}
                {item.votes.map((v) => {
                  const r = finalResult(v);
                  return r ? (
                    <p key={v.id} className="small">
                      <strong>決議：</strong>
                      {r.text}
                    </p>
                  ) : null;
                })}
                {item.note && <p className="small">備註：{item.note}</p>}
              </article>
            ))}
          </div>
        );
      })}
      {items.length > 0 && <p className="small muted">議程共 {items.length} 案。表決門檻依{settings.name}的議事設定。</p>}
    </section>
  );
}

/** 編輯會議：基本資料與議程一起存，附上版本；別人剛改過就請使用者載入最新的內容 */
function SittingEditor({
  organ,
  settings,
  sitting,
  onSaved,
  onCancel,
  onLatest,
}: {
  organ: string;
  settings: CouncilSettings;
  sitting: Sitting;
  onSaved: (s: Sitting) => void;
  onCancel: () => void;
  onLatest: (s: Sitting) => void;
}) {
  const api = useCouncilApi();
  const [d, setD] = useState({ title: sitting.title, date: sitting.date, time: sitting.time, place: sitting.place, chair: sitting.chair, recorder: sitting.recorder, staff: sitting.staff, observers: sitting.observers });
  const [items, setItems] = useState<AgendaItem[]>(orderedItems(sitting));
  const [conflict, setConflict] = useState<Sitting>();
  const [problem, setProblem] = useState<string>();
  const { busy, error, run } = useBusy();
  const members = sortedMembers(settings);
  const save = () =>
    run('save', async () => {
      try {
        const next = await api.act(organ, sitting.id, 'council.sitting.update', { baseVersion: sitting.version, patch: { ...d, items: itemsForSave(items) } });
        if (next) onSaved(next);
      } catch (e) {
        if (e instanceof CouncilError && e.status === 409 && e.latest) setConflict(e.latest as Sitting);
        throw e;
      }
    });
  const memberOptions = (
    <>
      <option value="">（未指定）</option>
      {members.map((m) => (
        <option key={m.person} value={m.person}>
          {memberName(m)}
        </option>
      ))}
    </>
  );
  return (
    <>
      <section className="card">
        <h2>會議資料</h2>
        <div className="form">
          <label>
            名稱
            <input value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} />
          </label>
          <label>
            日期
            <input type="date" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} />
          </label>
          <label>
            時間
            <input type="time" value={d.time} onChange={(e) => setD({ ...d, time: e.target.value })} />
          </label>
          <label>
            地點
            <input value={d.place} onChange={(e) => setD({ ...d, place: e.target.value })} />
          </label>
          <label>
            主席
            <select value={d.chair} onChange={(e) => setD({ ...d, chair: e.target.value })}>
              {memberOptions}
            </select>
          </label>
          <label>
            紀錄
            <select value={d.recorder} onChange={(e) => setD({ ...d, recorder: e.target.value })}>
              {memberOptions}
            </select>
          </label>
          <label>
            列席
            <input value={d.observers} placeholder="例：學生會會長、秘書處" onChange={(e) => setD({ ...d, observers: e.target.value })} />
          </label>
        </div>
        <p className="small muted">主席沒指定時是議長（委員會會議是召委）。紀錄可以自行更正已宣告的表決結果。</p>
        <p className="small">議事人員（可以操作簽到與表決）：</p>
        <div className="chips">
          {members.map((m) => {
            const on = d.staff.includes(m.person);
            return (
              <label key={m.person} className={on ? 'chip on' : 'chip'}>
                <input type="checkbox" checked={on} onChange={(e) => setD({ ...d, staff: e.target.checked ? [...d.staff, m.person] : d.staff.filter((x) => x !== m.person) })} />
                {memberName(m)}
              </label>
            );
          })}
        </div>
      </section>

      <section className="card">
        <h2>議程</h2>
        {SECTIONS.map((sec) => {
          const list = items.filter((i) => i.section === sec.id);
          return (
            <div key={sec.id} className="agenda-section">
              <div className="row">
                <h3 className="grow">{sec.name}</h3>
                <button onClick={() => setItems([...items, blankItem(sec.id)])}>加一案</button>
              </div>
              {list.map((item, i) => (
                <ItemEditor
                  key={item.id}
                  settings={settings}
                  item={item}
                  label={itemLabel({ items }, item)}
                  first={i === 0}
                  last={i === list.length - 1}
                  onChange={(patch) => setItems(updateItem(items, item.id, patch))}
                  onMove={(dir) => setItems(moveItem(items, item.id, dir))}
                  onRemove={() => {
                    const r = removeItem(items, item.id);
                    if (!r.ok) return setProblem(r.problem);
                    setProblem(undefined);
                    setItems(r.value);
                  }}
                />
              ))}
            </div>
          );
        })}
        {problem && <p className="error small">{problem}</p>}
      </section>

      <div className="savebar">
        {error && <p className="notice error">{error}</p>}
        <div className="row">
          <span className="grow small">會議資料與議程一起儲存</span>
          {conflict ? (
            <button className="primary" onClick={() => (onLatest(conflict), onCancel())}>
              載入最新的內容（放棄這次的修改）
            </button>
          ) : (
            <>
              <button disabled={!!busy} onClick={onCancel}>
                取消
              </button>
              <button className="primary" disabled={!!busy} onClick={() => void save()}>
                {busy ? '儲存中…' : '儲存'}
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function ItemEditor({
  settings,
  item,
  label,
  first,
  last,
  onChange,
  onMove,
  onRemove,
}: {
  settings: CouncilSettings;
  item: AgendaItem;
  label: string;
  first: boolean;
  last: boolean;
  onChange: (patch: Partial<AgendaItem>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const members = sortedMembers(settings);
  const proposerKind = item.proposer?.kind ?? '';
  const asMember = (person: string): Proposer | undefined => {
    const m = settings.members.find((x) => x.person === person);
    return m ? { kind: 'member', id: m.person, name: memberName(m) } : undefined;
  };
  return (
    <div className="editor">
      <div className="row">
        <strong className="grow">{label}</strong>
        <select value={item.section} onChange={(e) => onChange({ section: e.target.value as SectionId })} aria-label="段落">
          {SECTIONS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select value={item.kind} onChange={(e) => onChange({ kind: e.target.value as ItemKind })} aria-label="種類">
          {ITEM_KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.name}
            </option>
          ))}
        </select>
        <select value={item.reading} onChange={(e) => onChange({ reading: e.target.value as Reading })} aria-label="讀會">
          {READINGS.map((r) => (
            <option key={r} value={r}>
              {r || '（不分讀會）'}
            </option>
          ))}
        </select>
        <button disabled={first} onClick={() => onMove(-1)} aria-label="往前">
          ↑
        </button>
        <button disabled={last} onClick={() => onMove(1)} aria-label="往後">
          ↓
        </button>
        <button className="danger" disabled={item.votes.length > 0} title={item.votes.length ? '已經有表決紀錄，不能刪除' : ''} onClick={onRemove}>
          刪除
        </button>
      </div>
      <textarea className="full" rows={2} value={item.title} placeholder="案由" onChange={(e) => onChange({ title: e.target.value })} />
      <div className="row">
        <span className="small">提案人</span>
        <select
          value={proposerKind}
          onChange={(e) => {
            const k = e.target.value;
            onChange({ proposer: k === 'member' ? asMember(members[0]?.person ?? '') : k === 'organ' ? { kind: 'organ', id: 'organ', name: '' } : undefined });
          }}
        >
          <option value="">（未填）</option>
          <option value="member">議員</option>
          <option value="organ">機關</option>
        </select>
        {proposerKind === 'member' && (
          <select value={item.proposer!.id} onChange={(e) => onChange({ proposer: asMember(e.target.value) })}>
            {members.map((m) => (
              <option key={m.person} value={m.person}>
                {memberName(m)}
              </option>
            ))}
          </select>
        )}
        {proposerKind === 'organ' && (
          <input value={item.proposer!.name} placeholder="機關名稱，例：學生會" onChange={(e) => onChange({ proposer: { kind: 'organ', id: e.target.value.trim() || 'organ', name: e.target.value } })} />
        )}
      </div>
      {proposerKind === 'member' && (
        <details>
          <summary className="small">連署人（{item.cosigners.length}）</summary>
          <div className="chips">
            {members
              .filter((m) => m.person !== item.proposer?.id)
              .map((m) => {
                const on = item.cosigners.some((c) => c.id === m.person);
                return (
                  <label key={m.person} className={on ? 'chip on' : 'chip'}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) => onChange({ cosigners: e.target.checked ? [...item.cosigners, asMember(m.person)!] : item.cosigners.filter((c) => c.id !== m.person) })}
                    />
                    {memberName(m)}
                  </label>
                );
              })}
          </div>
        </details>
      )}
      <textarea className="full" rows={3} value={item.explanation} placeholder="說明（每行一點）" onChange={(e) => onChange({ explanation: e.target.value })} />
      <input className="full" value={item.note} placeholder="備註（可不填）" onChange={(e) => onChange({ note: e.target.value })} />
    </div>
  );
}

const LOG_NAMES: Record<string, string> = {
  'council.sitting.create': '建立會議',
  'council.sitting.update': '編輯會議與議程',
  'council.sitting.publish': '公告',
  'council.sitting.cancel': '撤銷',
  'council.sitting.open': '開會',
  'council.sitting.close': '散會',
  'council.attend.set': '記錄出缺席',
  'council.attend.signin': '簽到',
  'council.attend.proxy': '委託投票',
  'council.observer.signin': '列席簽到',
  'council.item.current': '進行到下一案',
  'council.vote.open': '開始表決',
  'council.vote.cast': '投票',
  'council.vote.manual': '輸入表決數',
  'council.vote.close': '截止投票',
  'council.vote.declare': '宣告結果',
  'council.vote.discard': '放棄表決',
  'council.vote.correct': '更正結果',
};

/** 這場會議的修改紀錄：議事人員看全部（含裝置），其他人只看會議進度與表決 */
function SittingLog({ organ, id, version }: { organ: string; id: string; version: number }) {
  const api = useCouncilApi();
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<CouncilLogEntry[]>();
  const { error, run } = useBusy();
  useEffect(() => {
    if (open) void run('log', async () => setLog(await api.log(organ, id)));
  }, [open, api, organ, id, version, run]);
  return (
    <details className="card" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>紀錄</summary>
      {error && <p className="notice error">{error}</p>}
      {open && !log && !error && <p className="muted">載入中…</p>}
      <ul className="list small">
        {log
          ?.slice()
          .reverse()
          .map((e) => (
            <li key={e.n}>
              <span className="mono">{when(e.at)}</span>　{LOG_NAMES[e.type] ?? e.type}　{e.name ?? ''}
              {e.deviceLabel && <span className="muted">（{e.deviceLabel}）</span>}
            </li>
          ))}
      </ul>
    </details>
  );
}
