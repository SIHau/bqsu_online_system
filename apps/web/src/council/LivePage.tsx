import { useState } from 'react';
import {
  allowedMethods,
  canManage,
  canOperate,
  CHOICES,
  evaluateVote,
  finalResult,
  ITEM_KINDS,
  itemLabel,
  orderedItems,
  proxyAllowed,
  quorumStatus,
  rollOf,
  SITTING_STATUS_NAMES,
  sittingName,
  tally,
  VOTE_METHODS,
} from '@bqsu/core';
import type { AgendaItem, AttendanceStatus, Choice, Counts, CouncilSettings, RollEntry, Sitting, Vote, VoteMethod } from '@bqsu/core';
import { CHOICE_NAMES, seatsOf } from './hemicycle';
import { Hemicycle } from './Hemicycle';
import { useBusy, useCouncilApi } from './hooks';
import { useRoom } from './room';

const ATTEND: Array<{ id: AttendanceStatus; name: string }> = [
  { id: 'present', name: '出席' },
  { id: 'leave', name: '請假' },
  { id: 'absent', name: '缺席' },
];

/**
 * 開會畫面（主席、紀錄、議事人員）：開會、簽到與請假委託、列席、目前議案、表決（開始、補登、截止、宣告、放棄、更正）、散會。
 * 電腦上左邊是會議操作與出席、右邊是議程與表決（使用者 2026-12-29）；手機上下排。
 * 畫面即時更新；每個動作都簽章寫進紀錄。
 */
export function LivePage({ organ, id }: { organ: string; id: string }) {
  const api = useCouncilApi();
  const room = useRoom(organ, id);
  const { busy, error, run } = useBusy();
  const { data, sitting } = room;
  if (room.error && !data) return <p className="notice error">{room.error}</p>;
  if (!data || sitting === undefined) return <p className="muted">載入中…</p>;
  if (!sitting) return <p className="notice">找不到這場會議。</p>;
  const { settings, canConvene, me } = data;
  const ctx = { actor: me ?? '', settings, canConvene };
  const operate = canOperate(ctx, sitting);
  const manage = canManage(ctx, sitting.kind, sitting.committee);
  const recorder = !!me && me === sitting.recorder;
  const act = (type: string, body: Record<string, unknown> = {}) =>
    run(type, async () => {
      const next = await api.act(organ, sitting.id, type, body);
      if (next) room.setSitting(next);
    });
  const live = sitting.status === 'open';
  const roll = rollOf(settings, sitting);
  const q = quorumStatus(settings, sitting);
  const openVote = sitting.items.flatMap((i) => i.votes).find((v) => v.status !== 'declared');

  return (
    <div className="live">
      <div className="live-side">
        <section className="card">
          <p className="small muted">
            <a href={`/council/${organ}/sittings`}>{settings.name}的會議</a> › <a href={`/council/${organ}/sittings/${sitting.id}`}>會議與議程</a>
          </p>
          <h1>{sittingName(settings, sitting)}</h1>
          <div className="row">
            <span className="tag">{SITTING_STATUS_NAMES[sitting.status]}</span>
            {sitting.practice && <span className="tag warn">測試會議：僅相關人員可看</span>}
            <span className={room.connected ? 'tag' : 'tag warn'}>{room.connected ? '即時更新中' : '連線中斷，每 10 秒重新讀取'}</span>
          </div>
          {!operate && <p className="notice">只有這場會議的主席、紀錄、議事人員與能管理的人可以操作；你看到的是唯讀畫面。</p>}
          {error && <p className="notice error">{error}</p>}
          <div className="row">
            {operate && (sitting.status === 'draft' || sitting.status === 'published') && (
              <button className="primary" disabled={!!busy} onClick={() => confirm('開會後名單會凍結，議員可以簽到、投票。確定開會？') && void act('council.sitting.open')}>
                開會
              </button>
            )}
            {operate && live && (
              <button disabled={!!busy || !!openVote} title={openVote ? '還有表決沒有宣告' : ''} onClick={() => confirm('散會後沒簽到也沒請假的會記為缺席，之後不能再表決。確定散會？') && void act('council.sitting.close')}>
                散會
              </button>
            )}
            <a className="button" href={`/vote/${organ}`} target="_blank" rel="noreferrer">
              手機投票頁
            </a>
            <a className="button" href={`/screen/${organ}?s=${sitting.id}`} target="_blank" rel="noreferrer">
              投影畫面
            </a>
          </div>
          <p className="small muted">議員用手機打開「{location.origin}/vote/{organ}」，用學校帳號登入後簽到、投票。</p>
        </section>

        <section className="card">
          <div className="row">
            <h2 className="grow">出席</h2>
            <span className={q.ok ? 'tag' : 'tag warn'}>
              出席 {q.present}／{q.total}，法定人數 {q.need}
              {q.ok ? '（已達）' : '（未達）'}
            </span>
          </div>
          <p className="small muted">代理算出席；人數不足只提醒，不擋表決。</p>
          <Hemicycle seats={seatsOf(settings, sitting, roll)} settings={settings} />
          <Attendance sitting={sitting} roll={roll} canEdit={operate && (live || sitting.status === 'published')} busy={!!busy} act={act} />
          <Observers sitting={sitting} canEdit={operate && live} busy={!!busy} act={act} />
        </section>
      </div>
      <div className="live-main">
        <section className="card">
          <h2>議程與表決</h2>
          {!sitting.items.length && <p className="muted">議程沒有議案。</p>}
          {orderedItems(sitting).map((item) => (
            <ItemPanel
              key={item.id}
              settings={settings}
              sitting={sitting}
              item={item}
              operate={operate && live}
              canCorrect={manage || recorder}
              canOpen={operate && live && !openVote}
              busy={!!busy}
              act={act}
            />
          ))}
        </section>
      </div>
    </div>
  );
}

type Act = (type: string, body?: Record<string, unknown>) => Promise<void>;

function Attendance({ sitting, roll, canEdit, busy, act }: { sitting: Sitting; roll: RollEntry[]; canEdit: boolean; busy: boolean; act: Act }) {
  const name = (p: string) => roll.find((r) => r.person === p)?.name ?? p;
  return (
    <table className="table">
      <tbody>
        {roll.map((r) => {
          const a = sitting.attendance[r.person];
          const proxies = roll.filter((x) => x.person !== r.person && sitting.attendance[x.person]?.status !== 'leave');
          return (
            <tr key={r.person}>
              <td>
                {r.name}
                {r.titles.length > 0 && <div className="small muted">{r.titles.join('、')}</div>}
              </td>
              <td>
                {canEdit ? (
                  <div className="row">
                    {ATTEND.map((s) => (
                      <button key={s.id} className={a?.status === s.id ? 'primary' : ''} disabled={busy} onClick={() => void act('council.attend.set', { person: r.person, status: s.id, proxy: s.id === 'leave' ? a?.proxy ?? '' : '' })}>
                        {s.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span>{ATTEND.find((s) => s.id === a?.status)?.name ?? '未簽到'}</span>
                )}
                {a && a.by !== r.person && a.status === 'present' && <div className="small muted">由議事人員代為簽到</div>}
              </td>
              <td>
                {a?.status === 'leave' &&
                  (canEdit ? (
                    <select value={a.proxy ?? ''} disabled={busy} onChange={(e) => void act('council.attend.set', { person: r.person, status: 'leave', proxy: e.target.value })}>
                      <option value="">不委託</option>
                      {proxies.map((x) => (
                        <option key={x.person} value={x.person}>
                          委託 {x.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    a.proxy && <span className="small">委託 {name(a.proxy)}</span>
                  ))}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Observers({ sitting, canEdit, busy, act }: { sitting: Sitting; canEdit: boolean; busy: boolean; act: Act }) {
  const [name, setName] = useState('');
  return (
    <>
      <h3>列席</h3>
      {sitting.observers && <p className="small">應列席：{sitting.observers}</p>}
      <p className="small">{sitting.observerSignIns.length ? `已簽到：${sitting.observerSignIns.map((o) => o.name).join('、')}` : '還沒有列席者簽到。'}（不算進法定人數）</p>
      {canEdit && (
        <div className="row">
          <input value={name} placeholder="列席者姓名、職稱" onChange={(e) => setName(e.target.value)} />
          <button disabled={busy || !name.trim()} onClick={() => void act('council.observer.signin', { name }).then(() => setName(''))}>
            列席簽到
          </button>
        </div>
      )}
    </>
  );
}

function ItemPanel({
  settings,
  sitting,
  item,
  operate,
  canCorrect,
  canOpen,
  busy,
  act,
}: {
  settings: CouncilSettings;
  sitting: Sitting;
  item: AgendaItem;
  operate: boolean;
  canCorrect: boolean;
  canOpen: boolean;
  busy: boolean;
  act: Act;
}) {
  const current = sitting.current === item.id;
  return (
    <div className={current ? 'editor current-item' : 'editor'}>
      <div className="row">
        <strong className="grow">
          {itemLabel(sitting, item)}　<span className="small muted">{ITEM_KINDS.find((k) => k.id === item.kind)?.name}</span>
          {item.reading && <span className="small muted">　{item.reading}</span>}
        </strong>
        {current ? <span className="tag">目前議案</span> : operate && <button disabled={busy} onClick={() => void act('council.item.current', { itemId: item.id })}>進行這一案</button>}
      </div>
      <p>{item.title || '（未填案由）'}</p>
      {item.votes.map((v) => (
        <VotePanel key={v.id} settings={settings} sitting={sitting} item={item} vote={v} operate={operate} canCorrect={canCorrect} busy={busy} act={act} />
      ))}
      {canOpen && <OpenVote item={item} busy={busy} act={act} />}
    </div>
  );
}

function OpenVote({ item, busy, act }: { item: AgendaItem; busy: boolean; act: Act }) {
  const methods = allowedMethods(item);
  const [method, setMethod] = useState<VoteMethod>(methods.includes('hands') ? 'hands' : methods[0]);
  const [question, setQuestion] = useState(`${item.title ? `「${item.title}」` : '本案'}是否通過`);
  const [phone, setPhone] = useState(true);
  return (
    <details>
      <summary className="small">開始表決</summary>
      <div className="row">
        <select value={method} onChange={(e) => setMethod(e.target.value as VoteMethod)}>
          {VOTE_METHODS.filter((m) => methods.includes(m.id)).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        {method !== 'consent' && (
          <label className="check">
            <input type="checkbox" checked={phone} onChange={(e) => setPhone(e.target.checked)} />
            開放手機投票
          </label>
        )}
      </div>
      <input className="full" value={question} placeholder="表決的問題" onChange={(e) => setQuestion(e.target.value)} />
      <p className="small muted">
        {item.kind === 'personnel' ? '人事案只能無記名投票。' : ''}
        {proxyAllowed(item, method) ? '請假委託的議員由受託人代投。' : '這種表決不能代理，委託人不算出席。'}開始後才簽到的人不能投這一次。
      </p>
      <button className="primary" disabled={busy} onClick={() => void act('council.vote.open', { itemId: item.id, method, question, phone: method !== 'consent' && phone })}>
        開始表決
      </button>
    </details>
  );
}

function VotePanel({ settings, sitting, item, vote: v, operate, canCorrect, busy, act }: { settings: CouncilSettings; sitting: Sitting; item: AgendaItem; vote: Vote; operate: boolean; canCorrect: boolean; busy: boolean; act: Act }) {
  const method = VOTE_METHODS.find((m) => m.id === v.method)!;
  const vid = { voteId: v.id };
  const counts = tally(v);
  const name = (p: string) => sitting.roll.find((r) => r.person === p)?.name ?? p;
  const { evaluation, warnings } = evaluateVote(settings, sitting.kind, sitting.roll.length, v);
  const [override, setOverride] = useState(false);
  const [ovOutcome, setOvOutcome] = useState<'passed' | 'failed'>('passed');
  const [ovReason, setOvReason] = useState('');
  const final = finalResult(v);
  return (
    <div className="vote">
      <p className="small">
        <strong>{method.name}</strong>　{v.question}
        {v.phone && '　（手機投票）'}　出席 {v.eligible.length} 人
        {Object.keys(v.proxies).length > 0 && `，其中代理 ${Object.keys(v.proxies).length} 人`}
      </p>
      {v.status !== 'declared' && (
        <>
          {v.method !== 'consent' && (
            <p className="tally">
              {CHOICES.map((c) => (
                <span key={c}>
                  {CHOICE_NAMES[c]} <strong>{counts[c]}</strong>
                </span>
              ))}
              {method.secret && v.phone && <span className="small muted">手機已投 {v.voted.length}／{v.eligible.length}</span>}
            </p>
          )}
          {operate && v.method === 'consent' && (
            <label className="check">
              <input type="checkbox" checked={v.objection} disabled={busy} onChange={(e) => void act('council.vote.manual', { ...vid, objection: e.target.checked })} />
              有人表示異議
            </label>
          )}
          {!method.secret && v.method !== 'consent' && <NamedBallots vote={v} name={name} operate={operate} busy={busy} act={act} />}
          {operate && v.method !== 'consent' && <ManualCounts vote={v} busy={busy} act={act} />}
          {operate && v.method !== 'consent' && counts.yes > 0 && (counts.yes === counts.no || counts.yes === counts.no + 1) && (
            <label className="small">
              可否同數或相差一票時主席：
              <select value={v.chairCast} disabled={busy} onChange={(e) => void act('council.vote.manual', { ...vid, chairCast: e.target.value })}>
                <option value="">不參加</option>
                <option value="yes">加入可方</option>
                <option value="no">加入否方</option>
              </select>
            </label>
          )}
          <p className={evaluation.kind === 'passed' ? 'small' : 'small warn'}>試算：{evaluation.text}</p>
          {warnings.map((w) => (
            <p key={w} className="small warn">
              提醒：{w}
            </p>
          ))}
          {operate && (
            <div className="row">
              {v.status === 'open' && v.phone && (
                <button disabled={busy} onClick={() => void act('council.vote.close', vid)}>
                  截止手機投票
                </button>
              )}
              <button className="primary" disabled={busy || (!override && evaluation.kind !== 'passed' && evaluation.kind !== 'failed')} onClick={() => confirm('宣告後結果寫進紀錄，只能用更正修改。確定宣告？') && void act('council.vote.declare', override ? { ...vid, override: { outcome: ovOutcome, reason: ovReason } } : vid)}>
                宣告結果
              </button>
              <label className="check small">
                <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
                特別門檻，由主席確認結果
              </label>
              <button className="danger" disabled={busy} onClick={() => confirm('放棄這次表決？表決資料會刪除，紀錄裡仍留下開始與放棄兩筆。') && void act('council.vote.discard', vid)}>
                放棄
              </button>
            </div>
          )}
          {operate && override && (
            <div className="row">
              <select value={ovOutcome} onChange={(e) => setOvOutcome(e.target.value as 'passed' | 'failed')}>
                <option value="passed">通過</option>
                <option value="failed">不通過</option>
              </select>
              <input className="grow" value={ovReason} placeholder="依據，例：章程第○條，出席三分之二同意" onChange={(e) => setOvReason(e.target.value)} />
            </div>
          )}
        </>
      )}
      {final && (
        <>
          <p>
            <strong>決議：</strong>
            {final.text}
          </p>
          {v.corrections.map((c, i) => (
            <p key={i} className="small muted">
              更正（{new Date(c.at).toLocaleString('zh-TW', { dateStyle: 'short', timeStyle: 'short' })}）：{c.reason}
            </p>
          ))}
          {canCorrect && <Correct vote={v} busy={busy} act={act} />}
        </>
      )}
      {item.kind === 'personnel' && v.status !== 'declared' && <p className="small muted">人事案不能代理投票。</p>}
    </div>
  );
}

function NamedBallots({ vote: v, name, operate, busy, act }: { vote: Vote; name: (p: string) => string; operate: boolean; busy: boolean; act: Act }) {
  return (
    <details open={v.method === 'rollcall'}>
      <summary className="small">逐人（{Object.keys(v.ballots).length}／{v.eligible.length} 已投）</summary>
      <table className="table small">
        <tbody>
          {v.eligible.map((p) => {
            const b = v.ballots[p];
            return (
              <tr key={p}>
                <td>
                  {name(p)}
                  {v.proxies[p] && <span className="muted">（由 {name(v.proxies[p])} 代投）</span>}
                </td>
                <td>
                  {b?.source === 'phone' ? (
                    <span>
                      {CHOICE_NAMES[b.choice]}
                      <span className="muted">（手機）</span>
                    </span>
                  ) : operate && v.status !== 'declared' ? (
                    <select value={b?.choice ?? ''} disabled={busy} onChange={(e) => void act('council.vote.manual', { voteId: v.id, ballots: { [p]: e.target.value || null } })}>
                      <option value="">未投</option>
                      {CHOICES.map((c) => (
                        <option key={c} value={c}>
                          {CHOICE_NAMES[c]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span>{b ? CHOICE_NAMES[b.choice] : '未投'}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </details>
  );
}

/** 現場票數（舉手、紙本投票）另外加上去 */
function ManualCounts({ vote: v, busy, act }: { vote: Vote; busy: boolean; act: Act }) {
  const [c, setC] = useState<Counts>(v.manual);
  const changed = CHOICES.some((k) => c[k] !== v.manual[k]);
  return (
    <div className="row small">
      <span>現場票數（加在手機票數上）：</span>
      {CHOICES.map((k) => (
        <label key={k}>
          {CHOICE_NAMES[k]}
          <input type="number" min={0} size={3} value={c[k]} onChange={(e) => setC({ ...c, [k]: Math.max(0, Number(e.target.value) || 0) })} />
        </label>
      ))}
      <button disabled={busy || !changed} onClick={() => void act('council.vote.manual', { voteId: v.id, counts: c })}>
        登記
      </button>
    </div>
  );
}

function Correct({ vote: v, busy, act }: { vote: Vote; busy: boolean; act: Act }) {
  const final = finalResult(v)!;
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState(final.outcome);
  const [counts, setCounts] = useState<Counts>(final.counts);
  const [reason, setReason] = useState('');
  if (!open)
    return (
      <button className="small" onClick={() => setOpen(true)}>
        更正結果
      </button>
    );
  return (
    <div className="editor">
      <div className="row small">
        <select value={outcome} onChange={(e) => setOutcome(e.target.value as 'passed' | 'failed')}>
          <option value="passed">通過</option>
          <option value="failed">不通過</option>
        </select>
        {CHOICES.map((k: Choice) => (
          <label key={k}>
            {CHOICE_NAMES[k]}
            <input type="number" min={0} size={3} value={counts[k]} onChange={(e) => setCounts({ ...counts, [k]: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
        ))}
      </div>
      <input className="full" value={reason} placeholder="更正的理由（必填，會寫進紀錄）" onChange={(e) => setReason(e.target.value)} />
      <div className="row">
        <button onClick={() => setOpen(false)}>取消</button>
        <button className="primary" disabled={busy || !reason.trim()} onClick={() => void act('council.vote.correct', { voteId: v.id, outcome, counts, reason }).then(() => setOpen(false))}>
          送出更正
        </button>
      </div>
      <p className="small muted">原本的結果會保留，最後一次更正為準。</p>
    </div>
  );
}
