import { useState } from 'react';
import { day } from '../admin/api';
import type { TenureView } from '../admin/api';
import { labelOf } from './PeoplePage';
import type { PeopleProps } from './PeoplePage';
import { currentTenures, nameOf, rosterOffices, tenureState, vacancies } from './util';

/**
 * 名冊：只列公職人員（使用者 2026-12-28）。依職位看，或依人看（一個人擔任多個職位時只算一列）。
 * 沒登入只看得到「名冊公開」的職位。本人、有「管理任免」的人、所屬機關首長可以改顯示名稱。
 */
export function Roster({ data, act, busy, error }: PeopleProps) {
  const { gov, me } = data;
  const policy = gov.policy!;
  const [by, setBy] = useState<'office' | 'person'>('office');
  const now = Date.now();
  const tenures = currentTenures(gov);
  const rename = me?.personnel?.rename ?? [];
  const logged = !!me;
  // 改顯示名稱：直接在名冊上改（留空改回任命時填的姓名或 Google 名字）
  const [editing, setEditing] = useState<{ email: string; name: string }>();
  const person = (x: TenureView) =>
    editing && editing.email === x.email ? (
      <span className="row">
        <input value={editing.name} maxLength={40} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="留空改回原本的名字" aria-label="顯示名稱" />
        <button
          className="primary"
          disabled={!!busy}
          onClick={() => void act('gov.name.set', { email: x.email, name: editing.name.trim() }).then((ok) => ok && setEditing(undefined))}
        >
          儲存
        </button>
        <button onClick={() => setEditing(undefined)}>取消</button>
      </span>
    ) : (
      <>
        {nameOf(x)}
        {x.email && rename.includes(x.email) && (
          <button className="small" disabled={!!busy} onClick={() => setEditing({ email: x.email!, name: x.name ?? '' })}>
            改名稱
          </button>
        )}
      </>
    );
  const status = (x: TenureView) => {
    const st = tenureState(x, now);
    return (
      <>
        {st === 'caretaker' && <span className="tag warn">看守中</span>}
        {st === 'future' && <span className="tag">{day(x.from)} 就職</span>}
        {x.proxy && <span className="tag">代為登錄</span>}
        {x.roster && <span className="tag muted">議事名冊</span>}
      </>
    );
  };
  const offices = rosterOffices(policy).filter((o) => logged || o.public);

  if (by === 'person') {
    const people = new Map<string, TenureView[]>();
    for (const x of tenures) {
      const key = x.email ?? `${x.name}#${x.id}`;
      people.set(key, [...(people.get(key) ?? []), x]);
    }
    return (
      <section className="card">
        <Switch by={by} setBy={setBy} />
        {error && <p className="notice error">{error}</p>}
        <table className="table">
          <thead>
            <tr>
              <th>姓名</th>
              <th>職位</th>
              {logged && <th>學校帳號</th>}
            </tr>
          </thead>
          <tbody>
            {[...people.values()].map((xs) => (
              <tr key={xs[0].id}>
                <td>{person(xs[0])}</td>
                <td>
                  {xs.map((x) => (
                    <div key={x.id}>
                      {labelOf(policy, x.office)}
                      {x.until && <span className="small muted">（到 {day(x.until)}）</span>} {status(x)}
                    </div>
                  ))}
                </td>
                {logged && <td className="mono small">{xs[0].email}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    );
  }

  return (
    <section className="card">
      <Switch by={by} setBy={setBy} />
      {error && <p className="notice error">{error}</p>}
      {!offices.length && <p className="muted">目前沒有公開的職位。</p>}
      {policy.organs
        .filter((g) => offices.some((o) => o.organ === g.id))
        .map((g) => (
          <div key={g.id} className="stack">
            <h3>{g.name}</h3>
            <table className="table">
              <thead>
                <tr>
                  <th>職位</th>
                  <th>姓名</th>
                  <th>任期到</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {offices
                  .filter((o) => o.organ === g.id)
                  .flatMap((o) => {
                    const holders = tenures.filter((x) => x.office === o.id);
                    const empty = vacancies(o, holders, now) ?? (holders.length ? 0 : 1);
                    const label = (
                      <>
                        {o.name}
                        {o.head && <span className="tag">首長</span>}
                      </>
                    );
                    return [
                      ...holders.map((x, i) => (
                        <tr key={x.id}>
                          <td>{i === 0 && label}</td>
                          <td>{person(x)}</td>
                          <td className="small">{day(x.until)}</td>
                          <td>{status(x)}</td>
                        </tr>
                      )),
                      ...(empty > 0
                        ? [
                            <tr key={`${o.id}#empty`}>
                              <td>{!holders.length && label}</td>
                              <td className="muted">{o.seats && o.seats > 1 ? `從缺 ${empty} 席` : '從缺'}</td>
                              <td />
                              <td />
                            </tr>,
                          ]
                        : []),
                    ];
                  })}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  );
}

function Switch({ by, setBy }: { by: 'office' | 'person'; setBy(b: 'office' | 'person'): void }) {
  return (
    <div className="seg">
      <button className={by === 'office' ? 'active' : ''} onClick={() => setBy('office')}>
        依職位
      </button>
      <button className={by === 'person' ? 'active' : ''} onClick={() => setBy('person')}>
        依人
      </button>
    </div>
  );
}
