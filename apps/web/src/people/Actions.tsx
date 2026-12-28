import { useState } from 'react';
import { normEmail, officeOf } from '@bqsu/core';
import { useLoad } from '../council/hooks';
import { useAdminApi } from '../admin/api';
import { useShell } from '../shell/ShellContext';
import { labelOf } from './PeoplePage';
import type { PeopleProps } from './PeoplePage';
import { currentTenures, dayEnd, dayStart, nameOf, tenureState } from './util';

/**
 * 任免：任命（公告當選）、免職、辭職、我的顯示名稱。只列伺服器說我能做的職位（/api/gov/me 的 personnel）。
 * 等待中的同意、背書、撤回在總覽。
 */
export function Actions(props: PeopleProps) {
  const p = props.data.me?.personnel;
  return (
    <>
      {props.error && <p className="notice error">{props.error}</p>}
      {!!p?.appoint.length && <Appoint {...props} />}
      {!!p?.dismiss.length && <Dismiss {...props} />}
      {!!p?.resign.length && <Resign {...props} />}
    </>
  );
}

function Appoint({ data, act, busy }: PeopleProps) {
  const api = useAdminApi();
  const { gov, me } = data;
  const policy = gov.policy!;
  const choices = me!.personnel!.appoint;
  // 登入過的帳號當作 email 的建議（看不到登入名單的人就不提示，直接填）
  const { data: known } = useLoad(() => api.accounts(false).catch(() => ({ accounts: [] })), [api]);
  const [office, setOffice] = useState(choices[0].office);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [until, setUntil] = useState('');
  const [start, setStart] = useState('');
  const [basis, setBasis] = useState('');
  const o = officeOf(policy, office)!;
  const right = choices.find((c) => c.office === office)!;
  const now = Date.now();
  const holders = currentTenures(gov).filter((x) => x.office === office && tenureState(x, now) !== 'caretaker');
  const send = async () => {
    const e = normEmail(email);
    const steps = [right.endorse && '首長背書', o.consentBy?.length && `宣告${o.consentLabel ?? '同意'}`].filter(Boolean).join('，再');
    const replace = o.seats === 1 && holders.length && !holders.some((x) => x.email === e) ? `\n${holders.map(nameOf).join('、')} 會在新人就任時同時卸任。` : '';
    const ok = await act(
      'gov.appoint',
      { office, email: e, ...(name.trim() ? { name: name.trim() } : {}), ...(until ? { until: dayEnd(until) } : {}), ...(start ? { start: dayStart(start) } : {}), ...(basis.trim() ? { basis: basis.trim() } : {}) },
      `任命 ${name.trim() || e} 為${labelOf(policy, office)}？${steps ? `\n送出後要等${steps}才生效。` : '\n送出就生效。'}${replace}`,
    );
    if (ok) {
      setEmail('');
      setName('');
      setBasis('');
    }
  };
  return (
    <section className="card">
      <h2>任命／公告當選</h2>
      <datalist id="people-accounts">
        {known?.accounts.map((a) => (
          <option key={a.actor} value={a.email}>
            {a.name}
          </option>
        ))}
      </datalist>
      <div className="form">
        <label>
          職位
          <select value={office} onChange={(e) => setOffice(e.target.value)}>
            {choices.map((c) => (
              <option key={c.office} value={c.office}>
                {labelOf(policy, c.office)}
                {c.proxy ? '（代為登錄）' : ''}
              </option>
            ))}
          </select>
        </label>
        {right.proxy && <p className="small notice warn">你不是法規規定的任命者，這筆會記成「代為登錄」{right.endorse ? '，要首長背書才生效' : ''}。</p>}
        {!right.proxy && right.endorse && <p className="small muted">這筆要首長背書才生效。</p>}
        <label>
          學校帳號 email（對方不用先登入過）
          <input type="email" list="people-accounts" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="例：310001@school.edu.tw" />
        </label>
        <label>
          姓名（選填；沒填顯示對方的 Google 名字）
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          任期屆滿日{o.termRequired ? '（必填）' : '（選填）'}
          <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <label>
          就職日（選填；公告當選時用，之前還不算在任）
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          依據（選填，例：學生會令字號、選委會公告）
          <input value={basis} maxLength={200} onChange={(e) => setBasis(e.target.value)} />
        </label>
      </div>
      {o.seats === 1 && holders.length > 0 && <p className="small muted">現任：{holders.map(nameOf).join('、')}；新人就任時前任同時卸任。</p>}
      <button className="primary" disabled={!!busy || !email.trim() || (o.termRequired && !until)} onClick={() => void send()}>
        送出任命
      </button>
    </section>
  );
}

function Dismiss({ data, act, busy }: PeopleProps) {
  const { gov, me } = data;
  const policy = gov.policy!;
  const now = Date.now();
  const tenures = currentTenures(gov).filter((x) => tenureState(x, now) !== 'future');
  // 不能免職自己（要離職用辭職）
  const self = normEmail(useShell().access.account?.email);
  const targets = me!.personnel!.dismiss.flatMap((c) => tenures.filter((x) => x.office === c.office && x.email !== self && !x.roster).map((x) => ({ ...c, x })));
  const [pick, setPick] = useState(0);
  const [reason, setReason] = useState('');
  const [basis, setBasis] = useState('');
  if (!targets.length) return null;
  const t = targets[Math.min(pick, targets.length - 1)];
  const send = async () => {
    const ok = await act(
      'gov.dismiss',
      { office: t.office, email: t.x.email, reason: reason.trim(), basis: basis.trim() },
      `免職${labelOf(policy, t.office)} ${nameOf(t.x)}？${t.endorse ? '\n要首長背書才生效。' : '\n送出就生效。'}`,
    );
    if (ok) {
      setReason('');
      setBasis('');
    }
  };
  return (
    <section className="card">
      <h2>免職</h2>
      <div className="form">
        <label>
          對象
          <select value={pick} onChange={(e) => setPick(Number(e.target.value))}>
            {targets.map((c, i) => (
              <option key={`${c.office}#${c.x.id}`} value={i}>
                {labelOf(policy, c.office)}：{nameOf(c.x)}
                {c.proxy ? '（代為登錄）' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          理由（必填）
          <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </label>
        <label>
          依據（必填，例：評議會裁判字號）
          <input value={basis} maxLength={200} onChange={(e) => setBasis(e.target.value)} />
        </label>
      </div>
      <button className="danger" disabled={!!busy || !reason.trim() || !basis.trim()} onClick={() => void send()}>
        送出免職
      </button>
    </section>
  );
}

function Resign({ data, act, busy }: PeopleProps) {
  const { gov, me } = data;
  const policy = gov.policy!;
  const mine = me!.personnel!.resign;
  const [office, setOffice] = useState(mine[0]);
  const [effective, setEffective] = useState('');
  const [reason, setReason] = useState('');
  const send = () =>
    void act(
      'gov.resign',
      { office, ...(effective ? { effective: dayEnd(effective) } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) },
      `辭去${labelOf(policy, office)}？${effective ? `\n${effective} 結束時生效。` : '\n送出就生效，不能撤回。'}`,
    );
  return (
    <section className="card">
      <h2>辭職</h2>
      <div className="form">
        <label>
          職位
          <select value={office} onChange={(e) => setOffice(e.target.value)}>
            {mine.map((o) => (
              <option key={o} value={o}>
                {labelOf(policy, o)}
              </option>
            ))}
          </select>
        </label>
        <label>
          生效日（選填；沒填就是現在）
          <input type="date" value={effective} onChange={(e) => setEffective(e.target.value)} />
        </label>
        <label>
          理由（選填）
          <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      <button className="danger" disabled={!!busy} onClick={send}>
        送出辭職
      </button>
    </section>
  );
}
