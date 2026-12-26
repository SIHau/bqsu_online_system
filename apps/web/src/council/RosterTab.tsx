import { useState } from 'react';
import { COUNCIL_ROLES, memberName, memberTitles, sortedMembers, vacancies } from '@bqsu/core';
import type { CouncilMember, CouncilRole, CouncilSettings } from '@bqsu/core';
import { addMember, moveMember, removeMember, updateMember } from './edit';
import { PartyDot } from './PartyDot';
import { SaveBar, useSettingsDraft } from './SaveBar';

/**
 * 名冊：誰是議員、年級、黨團、委員會與職務、簽到簿次序。
 * 人事搬過來之前全部手動維護；可以用學校帳號加入還沒登入過的人，姓名不填時等本人登入後補上 Google 帳號的名稱。
 * 依使用者決定，名冊不提醒席次、委員會人數等法規條件。
 */
export function RosterTab({ settings, canEdit, save, reload }: { settings: CouncilSettings; canEdit: boolean; save: (s: CouncilSettings) => Promise<void>; reload: () => Promise<void> }) {
  const { draft, setDraft, dirty, reset } = useSettingsDraft(settings);
  const [editing, setEditing] = useState(false);
  const shown = editing ? draft : settings;
  const v = vacancies(shown);
  const members = sortedMembers(shown);
  return (
    <>
      <section className="card">
        <div className="row">
          <h2 className="grow">名冊（{members.length} 人）</h2>
          {canEdit && !editing && <button onClick={() => setEditing(true)}>編輯名冊</button>}
          {editing && !dirty && <button onClick={() => setEditing(false)}>完成</button>}
        </div>
        <p className="small muted">
          法定席次 {shown.seatsByGrade.length ? shown.seatsByGrade.reduce((a, g) => a + g.seats, 0) : shown.seats} 席，從缺 {v.total} 席
          {v.byGrade.length > 0 && `（${v.byGrade.map((g) => `${g.grade} ${g.vacant}`).join('、')}）`}。
        </p>
        {!members.length && <p className="muted">名冊上還沒有人。</p>}
        {!editing ? (
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>姓名</th>
                <th>年級</th>
                <th>黨團</th>
                <th>委員會</th>
                <th>職務</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.person}>
                  <td className="muted">{m.order}</td>
                  <td>
                    {memberName(m)}
                    {canEdit && m.email && <div className="small muted">{m.email}</div>}
                  </td>
                  <td>{m.grade ?? ''}</td>
                  <td>
                    <PartyDot settings={shown} party={m.party} /> {shown.parties.find((p) => p.id === m.party)?.name ?? '無'}
                  </td>
                  <td className="small">{m.committees.map((c) => shown.committees.find((x) => x.id === c)?.name ?? c).join('、')}</td>
                  <td className="small">{memberTitles(shown, m).join('、')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="stack">
            {members.map((m, i) => (
              <MemberEditor key={m.person} settings={draft} member={m} first={i === 0} last={i === members.length - 1} onChange={setDraft} />
            ))}
          </div>
        )}
      </section>
      {editing && <AddMember settings={draft} onAdd={setDraft} />}
      {editing && <SaveBar dirty={dirty} onSave={() => save(draft)} onReset={reset} reload={reload} />}
    </>
  );
}

function toggle<T>(list: T[], x: T, on: boolean): T[] {
  return on ? [...new Set([...list, x])] : list.filter((y) => y !== x);
}

function MemberEditor({ settings, member: m, first, last, onChange }: { settings: CouncilSettings; member: CouncilMember; first: boolean; last: boolean; onChange: (s: CouncilSettings) => void }) {
  const set = (patch: Partial<CouncilMember>) => onChange(updateMember(settings, m.person, patch));
  return (
    <div className="editor">
      <div className="row">
        <span className="muted mono">{m.order}</span>
        <input className="grow" value={m.name} placeholder={m.email ? '姓名（不填：本人登入後補上）' : '姓名'} onChange={(e) => set({ name: e.target.value })} />
        <input value={m.grade ?? ''} placeholder="年級" size={5} onChange={(e) => set({ grade: e.target.value })} />
        <select value={m.party ?? ''} onChange={(e) => set({ party: e.target.value || undefined })}>
          <option value="">無黨團</option>
          {settings.parties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <PartyDot settings={settings} party={m.party} />
        <button disabled={first} onClick={() => onChange(moveMember(settings, m.person, -1))} aria-label="往前">
          ↑
        </button>
        <button disabled={last} onClick={() => onChange(moveMember(settings, m.person, 1))} aria-label="往後">
          ↓
        </button>
        <button className="danger" onClick={() => confirm(`把${memberName(m)}從名冊移除？`) && onChange(removeMember(settings, m.person))}>
          移除
        </button>
      </div>
      {m.email && <p className="small muted">學校帳號：{m.email}</p>}
      <div className="chips">
        {COUNCIL_ROLES.map((r) => (
          <label key={r.id} className={m.roles.includes(r.id) ? 'chip on' : 'chip'}>
            <input type="checkbox" checked={m.roles.includes(r.id)} onChange={(e) => set({ roles: toggle<CouncilRole>(m.roles, r.id, e.target.checked) })} />
            {r.name}
          </label>
        ))}
      </div>
      {settings.committees.length > 0 && (
        <div className="chips">
          {settings.committees.map((c) => {
            const inIt = m.committees.includes(c.id);
            return (
              <span key={c.id} className={inIt ? 'chip on' : 'chip'}>
                <label>
                  <input type="checkbox" checked={inIt} onChange={(e) => set({ committees: toggle(m.committees, c.id, e.target.checked) })} />
                  {c.name}
                </label>
                {inIt && (
                  <label className="small">
                    <input type="checkbox" checked={m.convenes.includes(c.id)} onChange={(e) => set({ convenes: toggle(m.convenes, c.id, e.target.checked) })} />
                    {c.convenerTitle ?? '召委'}
                  </label>
                )}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AddMember({ settings, onAdd }: { settings: CouncilSettings; onAdd: (s: CouncilSettings) => void }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [grade, setGrade] = useState('');
  const [party, setParty] = useState('');
  const [problem, setProblem] = useState<string>();
  const add = () => {
    const r = addMember(settings, { email, name, grade, party });
    if (!r.ok) return setProblem(r.problem);
    setProblem(undefined);
    setEmail('');
    setName('');
    onAdd(r.value);
  };
  return (
    <section className="card">
      <h2>加入議員</h2>
      <p className="small muted">填學校帳號（email）。本人用這個帳號登入後就能簽到、投票；姓名不填時，等本人登入後用 Google 帳號的名稱。</p>
      <div className="row">
        <input className="grow" type="email" value={email} placeholder="學校帳號，例：510123@…" onChange={(e) => setEmail(e.target.value)} />
        <input value={name} placeholder="姓名（可不填）" onChange={(e) => setName(e.target.value)} />
        <input value={grade} placeholder="年級" size={5} onChange={(e) => setGrade(e.target.value)} />
        <select value={party} onChange={(e) => setParty(e.target.value)}>
          <option value="">無黨團</option>
          {settings.parties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button onClick={add}>加入</button>
      </div>
      {problem && <p className="error small">{problem}</p>}
    </section>
  );
}
