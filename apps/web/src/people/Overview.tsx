import { useState } from 'react';
import { ENDORSE_LABELS } from '@bqsu/core';
import { day, when } from '../admin/api';
import type { AmendPendingView, PendingView } from '../admin/api';
import { labelOf } from './PeoplePage';
import type { PeopleProps } from './PeoplePage';
import { DAY, currentTenures, nameOf, peopleCount, rosterOffices, tenureState, vacancies } from './util';

/** 總覽：待我處理、等待中的任免與職務更動、現任人數、從缺、看守、30 天內屆滿 */
export function Overview(props: PeopleProps) {
  const { data, error } = props;
  const { gov, me } = data;
  const policy = gov.policy!;
  const now = Date.now();
  const tenures = currentTenures(gov);
  const serving = tenures.filter((x) => tenureState(x, now) === 'serving');
  const caretakers = tenures.filter((x) => tenureState(x, now) === 'caretaker');
  const soon = serving.filter((x) => x.until && Date.parse(x.until) - now < 30 * DAY);
  const vacant = rosterOffices(policy).flatMap((o) => {
    const v = vacancies(o, tenures, now);
    return v ? [{ office: o.id, n: v }] : [];
  });
  const pending = gov.personnel?.pending ?? [];
  const mine = pending.filter((x) => me?.personnel?.consent.includes(x.n) || me?.personnel?.countersign.includes(x.n));
  const others = pending.filter((x) => !mine.includes(x));
  const amend = gov.amend?.pending;
  return (
    <>
      {(mine.length > 0 || (amend && me?.amend?.countersign)) && (
        <section className="card">
          <h2>待我處理</h2>
          {error && <p className="notice error">{error}</p>}
          {amend && me?.amend?.countersign && <AmendCard p={amend} {...props} />}
          {mine.map((x) => (
            <PendingCard key={x.n} p={x} {...props} />
          ))}
        </section>
      )}
      <section className="card">
        <h2>現況</h2>
        <div className="stats">
          <div>
            <strong>{peopleCount(serving)}</strong> 人在任
          </div>
          <div>
            <strong>{peopleCount(caretakers)}</strong> 人看守中
          </div>
          <div>
            <strong>{peopleCount(soon)}</strong> 人 30 天內屆滿
          </div>
          <div>
            <strong>{vacant.reduce((n, v) => n + v.n, 0)}</strong> 席從缺
          </div>
        </div>
        {caretakers.length > 0 && (
          <p className="small">
            看守中（任期已滿、還沒有人接任，只剩看守權限）：{caretakers.map((x) => `${nameOf(x)}（${labelOf(policy, x.office)}，${day(x.until)} 屆滿）`).join('、')}
          </p>
        )}
        {soon.length > 0 && <p className="small">30 天內屆滿：{soon.map((x) => `${nameOf(x)}（${labelOf(policy, x.office)}，${day(x.until)}）`).join('、')}</p>}
        {vacant.length > 0 && <p className="small">從缺：{vacant.map((v) => `${labelOf(policy, v.office)} ${v.n} 席`).join('、')}</p>}
      </section>
      {(others.length > 0 || (amend && !me?.amend?.countersign)) && (
        <section className="card">
          <h2>等待中</h2>
          {!mine.length && error && <p className="notice error">{error}</p>}
          {amend && !me?.amend?.countersign && <AmendCard p={amend} {...props} />}
          {others.map((x) => (
            <PendingCard key={x.n} p={x} {...props} />
          ))}
        </section>
      )}
    </>
  );
}

const stageText = (p: PendingView, policy: Parameters<typeof labelOf>[0]) =>
  p.stage === 'countersign' ? '等首長背書' : `等宣告${policy?.offices.find((o) => o.id === p.office)?.consentLabel ?? '同意'}`;

/** 一筆等待中的任命或免職，附上我能按的按鈕 */
export function PendingCard({ p, data, act, busy }: PeopleProps & { p: PendingView }) {
  const { gov, me } = data;
  const policy = gov.policy;
  const [text, setText] = useState('');
  const can = me?.personnel;
  const consent = can?.consent.includes(p.n);
  const countersign = can?.countersign.includes(p.n);
  const withdraw = can?.withdraw.includes(p.n);
  const what = p.type === 'gov.appoint' ? `任命 ${nameOf(p)} 為${labelOf(policy, p.office)}` : `免職${labelOf(policy, p.office)} ${nameOf(p)}`;
  return (
    <div className="editor">
      <div className="row">
        <strong className="grow">{what}</strong>
        <span className="tag warn">{stageText(p, policy)}</span>
        {p.proxy && <span className="tag">代為登錄</span>}
      </div>
      <p className="small muted">
        {p.by.name ?? p.by.email} 在 {when(p.at)} 送出
        {p.until && `；任期到 ${day(p.until)}`}
        {p.start && `；就職日 ${day(p.start)}`}
        {p.reason && `；理由：${p.reason}`}
        {p.basis && `；依據：${p.basis}`}
      </p>
      {(consent || countersign) && (
        <input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={consent ? '會議決議（例：第十五屆第三次常會表決通過）' : '拒絕背書時寫理由'} />
      )}
      <div className="row">
        {consent && (
          <>
            <button className="primary" disabled={!!busy || !text.trim()} onClick={() => void act('gov.consent', { appointment: p.n, resolution: text.trim() })}>
              宣告同意
            </button>
            <button disabled={!!busy || !text.trim()} onClick={() => void act('gov.consent.deny', { appointment: p.n, resolution: text.trim() }, '宣告不同意？這筆任命會結束。')}>
              宣告不同意
            </button>
          </>
        )}
        {countersign && (
          <>
            <button className="primary" disabled={!!busy} onClick={() => void act('gov.countersign', { record: p.n }, `背書：${what}？`)}>
              背書
            </button>
            <button disabled={!!busy || !text.trim()} onClick={() => void act('gov.countersign.reject', { record: p.n, reason: text.trim() })}>
              拒絕背書
            </button>
          </>
        )}
        {withdraw && (
          <button disabled={!!busy} onClick={() => void act('gov.withdraw', { record: p.n }, '撤回這筆？')}>
            撤回
          </button>
        )}
      </div>
    </div>
  );
}

/** 等待背書的職務更動 */
export function AmendCard({ p, data, act, busy }: PeopleProps & { p: AmendPendingView }) {
  const { gov, me } = data;
  const policy = gov.policy!;
  const [reason, setReason] = useState('');
  const organName = (id: string) => policy.organs.find((o) => o.id === id)?.name ?? id;
  return (
    <div className="editor">
      <div className="row">
        <strong className="grow">職務更動（{p.changes.length} 項）</strong>
        <span className="tag warn">等首長背書</span>
      </div>
      <ul className="small">
        {p.changes.map((c, i) => (
          <li key={i}>{c.text}</li>
        ))}
      </ul>
      <p className="small muted">
        {p.by.name ?? p.by.email} 在 {when(p.at)} 送出；依據：{p.basis}
        {p.note && `；說明：${p.note}`}
      </p>
      <p className="small">
        要背書（{ENDORSE_LABELS.office}）：
        {p.need.map((o) => `${organName(o)}${p.signed.some((s) => s.organ === o) ? '（已背書）' : ''}`).join('、')}
      </p>
      {me?.amend?.countersign && <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="拒絕背書時寫理由" />}
      <div className="row">
        {me?.amend?.countersign && (
          <>
            <button className="primary" disabled={!!busy} onClick={() => void act('gov.office.countersign', { record: p.n }, '背書這筆職務更動？')}>
              背書
            </button>
            <button disabled={!!busy || !reason.trim()} onClick={() => void act('gov.office.reject', { record: p.n, reason: reason.trim() })}>
              拒絕背書
            </button>
          </>
        )}
        {me?.amend?.withdraw && (
          <button disabled={!!busy} onClick={() => void act('gov.office.withdraw', { record: p.n }, '撤回這筆職務更動？')}>
            撤回
          </button>
        )}
      </div>
    </div>
  );
}
