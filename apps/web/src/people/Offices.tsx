import { useMemo, useState } from 'react';
import { ENDORSE_KINDS, ENDORSE_LABELS, OFFICE_TAGS, OFFICE_TAG_LABELS, POWERS, POWER_LABELS, TESTER_OFFICE, activeOffices, amendChanges, amendProblem, amendedPolicy, officeLabel } from '@bqsu/core';
import type { AmendDraft, EndorseKind, Office, OfficeTag, Policy, Power } from '@bqsu/core';
import { day } from '../admin/api';
import { AmendCard } from './Overview';
import type { PeopleProps } from './PeoplePage';

/**
 * 機關與職位：現行設定（每個職位的席次、權限、任免規則、用途標記），以及職務更動。
 * 有「增刪職務」權限的人可以修改；依據必填，管理員改的要首長背書（使用者 2026-12-28）。
 */
export function Offices(props: PeopleProps) {
  const { data, act, busy, error } = props;
  const { gov, me } = data;
  const policy = gov.policy!;
  const [editing, setEditing] = useState(false);
  const pending = gov.amend?.pending;
  const canEdit = !!me?.amend?.edit && !pending;
  if (editing && canEdit)
    return (
      <OfficeEditor
        policy={policy}
        endorse={!!me?.amend?.edit?.endorse}
        busy={!!busy}
        error={error}
        onCancel={() => setEditing(false)}
        onSubmit={async (draft, basis, note) => {
          if (await act('gov.office.amend', { ...draft, basis, ...(note ? { note } : {}) })) setEditing(false);
        }}
      />
    );
  return (
    <>
      {pending && (
        <section className="card">
          <h2>等待背書的職務更動</h2>
          {error && <p className="notice error">{error}</p>}
          <AmendCard p={pending} {...props} />
        </section>
      )}
      <section className="card">
        <div className="row">
          <h2 className="grow">機關與職位</h2>
          {canEdit && (
            <button className="primary" onClick={() => setEditing(true)}>
              職務更動
            </button>
          )}
        </div>
        {policy.organs
          .filter((g) => g.id !== 'testing')
          .map((g) => (
            <div key={g.id} className="stack">
              <h3>
                {g.name}
                {g.basis && <span className="small muted">　{g.basis}</span>}
              </h3>
              {!!g.formerNames?.length && <p className="small muted">舊名：{g.formerNames.map((f) => `${f.name}（到 ${day(f.until)}）`).join('、')}</p>}
              <table className="table">
                <thead>
                  <tr>
                    <th>職位</th>
                    <th>席次</th>
                    <th>權限</th>
                    <th>任免</th>
                  </tr>
                </thead>
                <tbody>
                  {activeOffices(policy)
                    .filter((o) => o.organ === g.id)
                    .map((o) => (
                      <tr key={o.id}>
                        <td>
                          {o.name}
                          {o.head && <span className="tag">首長</span>}
                          {o.public && <span className="tag muted">名冊公開</span>}
                          {o.account && <span className="tag muted">機關帳號 {o.account}</span>}
                          {o.tags?.map((t) => (
                            <span key={t} className="tag muted">
                              {OFFICE_TAG_LABELS[t].split('（')[0]}
                            </span>
                          ))}
                        </td>
                        <td>{o.seats ?? '不限'}</td>
                        <td className="small">
                          {o.powers.length === POWERS.length ? '全部' : o.powers.map((p) => POWER_LABELS[p]).join('、') || '—'}
                          {!!o.caretakerPowers?.length && <div className="muted">看守：{o.caretakerPowers.map((p) => POWER_LABELS[p]).join('、')}</div>}
                          {!!o.endorse?.length && <div className="muted">{o.endorse.map((k) => ENDORSE_LABELS[k]).join('、')}要首長背書</div>}
                        </td>
                        <td className="small">
                          {o.account ? (
                            '用機關帳號登入就擔任'
                          ) : (
                            <>
                              <div>任命：{names(policy, o.appointBy)}</div>
                              {!!o.consentBy?.length && <div>宣告同意：{names(policy, o.consentBy)}</div>}
                              <div>免職：{names(policy, o.dismissBy ?? [])}</div>
                              {o.termRequired && <div className="muted">任期必填</div>}
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ))}
        <p className="small">
          測試階段結束後，停用網站要{policy.resetBy?.length ? `${names(policy, policy.resetBy)}都同意` : '……沒有設定，不能停用'}。
        </p>
        {!me?.amend?.edit && <p className="small muted">有「增刪職務」權限的人可以做職務更動。</p>}
      </section>
      {!!gov.amend?.done.length && (
        <section className="card">
          <h2>職務更動紀錄</h2>
          <ul className="list">
            {gov.amend.done
              .slice()
              .reverse()
              .map((d) => (
                <li key={d.n}>
                  <div className="small muted">
                    {day(d.at)}・{d.by.name ?? d.by.email}・依據：{d.basis}
                  </div>
                  {d.changes.map((c, i) => (
                    <div key={i}>{c.text}</div>
                  ))}
                </li>
              ))}
          </ul>
        </section>
      )}
    </>
  );
}

const names = (p: Policy, ids: string[]) => ids.map((id) => officeLabel(p, id)).join('、') || '—';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

/** 網頁送出的設定：測試人員照舊不送 */
const draftOf = (p: Policy): AmendDraft => ({
  organs: p.organs.filter((o) => o.id !== 'testing'),
  offices: p.offices.filter((o) => o.id !== TESTER_OFFICE),
  ...(p.resetBy ? { resetBy: p.resetBy } : {}),
});

type DraftOffice = AmendDraft['offices'][number];

function OfficeEditor({
  policy,
  endorse,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  policy: Policy;
  endorse: boolean;
  busy: boolean;
  error?: string;
  onCancel(): void;
  onSubmit(draft: AmendDraft, basis: string, note: string): Promise<void>;
}) {
  const [draft, setDraft] = useState<AmendDraft>(() => draftOf(policy));
  const [basis, setBasis] = useState('');
  const [note, setNote] = useState('');
  const [newOrgan, setNewOrgan] = useState('');
  const [now] = useState(() => new Date().toISOString());
  const check = useMemo(() => amendProblem(policy, { ...draft }, now), [policy, draft, now]);
  const changes = useMemo(() => amendChanges(policy, amendedPolicy(policy, draft, now)), [policy, draft, now]);
  const preview = useMemo(() => amendedPolicy(policy, draft, now), [policy, draft, now]);
  const setOffice = (id: string, patch: Partial<DraftOffice>) => setDraft({ ...draft, offices: draft.offices.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  const setOrgan = (id: string, patch: { name?: string; basis?: string }) => setDraft({ ...draft, organs: draft.organs.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  const addOffice = (organ: string, account: boolean) =>
    setDraft({
      ...draft,
      offices: [
        ...draft.offices,
        account
          ? { id: `${organ}/account-${uid()}`, organ, name: '機關帳號', powers: ['doc.send', 'doc.receive'], appointBy: [], account: '' }
          : { id: `${organ}/office-${uid()}`, organ, name: '新職位', powers: [], appointBy: [] },
      ],
    });
  const addOrgan = () => {
    if (!newOrgan.trim()) return;
    setDraft({ ...draft, organs: [...draft.organs, { id: `organ-${uid()}`, name: newOrgan.trim() }] });
    setNewOrgan('');
  };
  const problem = 'problem' in check && check.problem !== '沒有任何更動' ? check.problem : undefined;
  return (
    <section className="card">
      <div className="row">
        <h2 className="grow">職務更動</h2>
        <button onClick={onCancel}>取消</button>
      </div>
      <p className="small">
        可以新增機關、改機關名（舊名會留著）、新增職位、改職位的設定、裁撤職位。不能刪機關、刪職位或把職位搬到別的機關。裁撤時現任者同時卸任。
        {endorse && '你送出的更動要被更動機關的首長背書才生效。'}
      </p>
      {draft.organs.map((g) => {
        const prev = policy.organs.find((x) => x.id === g.id);
        return (
          <div key={g.id} className="stack">
            <div className="row">
              <input className="grow" value={g.name} maxLength={40} onChange={(e) => setOrgan(g.id, { name: e.target.value })} aria-label="機關名稱" />
              <input value={g.basis ?? ''} maxLength={200} onChange={(e) => setOrgan(g.id, { basis: e.target.value || undefined })} placeholder="依據條文（選填）" />
            </div>
            {prev && prev.name !== g.name && <p className="small muted">改名後「{prev.name}」會記成舊名，舊公文對得上。</p>}
            {draft.offices
              .filter((o) => o.organ === g.id)
              .map((o) => (
                <OfficeFields key={o.id} o={o} prev={policy.offices.find((x) => x.id === o.id)} all={preview} set={(patch) => setOffice(o.id, patch)} />
              ))}
            <div className="row">
              <button onClick={() => addOffice(g.id, false)}>＋ 新增職位</button>
              <button onClick={() => addOffice(g.id, true)}>＋ 新增機關帳號</button>
            </div>
          </div>
        );
      })}
      <div className="row">
        <input className="grow" value={newOrgan} maxLength={40} onChange={(e) => setNewOrgan(e.target.value)} placeholder="新機關名稱" />
        <button disabled={!newOrgan.trim()} onClick={addOrgan}>
          ＋ 新增機關
        </button>
      </div>
      <div className="form">
        <fieldset>
          <legend>測試階段結束後，停用網站要這些職位的現任者都同意</legend>
          <Picks all={preview} value={draft.resetBy ?? []} onChange={(resetBy) => setDraft({ ...draft, resetBy })} />
        </fieldset>
      </div>
      <h3>這次的更動</h3>
      {changes.length ? (
        <ul>
          {changes.map((c, i) => (
            <li key={i}>{c.text}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">還沒有更動。</p>
      )}
      {problem && <p className="notice error">{problem}</p>}
      <div className="form">
        <label>
          依據（必填，例：修法公布的字號）
          <input value={basis} maxLength={200} onChange={(e) => setBasis(e.target.value)} />
        </label>
        <label>
          說明（選填）
          <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      {error && <p className="notice error">{error}</p>}
      <button
        className="primary"
        disabled={busy || !changes.length || !!problem || !basis.trim()}
        onClick={() => {
          if (window.confirm(`送出 ${changes.length} 項職務更動？${endorse ? '要首長背書才生效。' : '送出就生效。'}`)) void onSubmit(draft, basis.trim(), note.trim());
        }}
      >
        送出 {changes.length} 項更動
      </button>
    </section>
  );
}

/** 一個職位的設定；裁撤過的不能再改 */
function OfficeFields({ o, prev, all, set }: { o: DraftOffice; prev?: Office; all: Policy; set(patch: Partial<DraftOffice>): void }) {
  if (prev?.abolished) return null;
  const toggle = <T,>(list: T[] | undefined, v: T) => (list?.includes(v) ? list.filter((x) => x !== v) : [...(list ?? []), v]);
  const isAccount = o.account !== undefined;
  return (
    <details className="editor">
      <summary>
        {o.name}
        {o.abolished && <span className="tag warn">要裁撤</span>}
        {!prev && <span className="tag">新增</span>}
      </summary>
      <div className="form">
        <label>
          名稱
          <input value={o.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} />
        </label>
        {isAccount ? (
          <label>
            機關帳號 email（可以不是學校帳號）
            <input type="email" value={o.account} onChange={(e) => set({ account: e.target.value.trim().toLowerCase() })} />
          </label>
        ) : (
          <>
            <label>
              席次（空白是不限）
              <input type="number" min={1} value={o.seats ?? ''} onChange={(e) => set({ seats: e.target.value ? Number(e.target.value) : undefined })} />
            </label>
            <label className="check">
              <input type="checkbox" checked={!!o.head} onChange={(e) => set({ head: e.target.checked || undefined })} />
              機關首長（負責背書）
            </label>
            <label className="check">
              <input type="checkbox" checked={!!o.termRequired} onChange={(e) => set({ termRequired: e.target.checked || undefined })} />
              任命時任期必填
            </label>
          </>
        )}
        <label className="check">
          <input type="checkbox" checked={!!o.public} onChange={(e) => set({ public: e.target.checked || undefined })} />
          名冊公開（沒登入也看得到現任者）
        </label>
        <fieldset>
          <legend>權限</legend>
          <div className="checks">
            {POWERS.map((p) => (
              <label key={p} className="check">
                <input type="checkbox" checked={o.powers.includes(p)} onChange={() => set({ powers: toggle<Power>(o.powers, p) })} />
                {POWER_LABELS[p]}
              </label>
            ))}
          </div>
        </fieldset>
        {!isAccount && (
          <>
            <fieldset>
              <legend>看守權限（任期屆滿、還沒有人接任時保留）</legend>
              <div className="checks">
                {POWERS.map((p) => (
                  <label key={p} className="check">
                    <input type="checkbox" checked={!!o.caretakerPowers?.includes(p)} onChange={() => set({ caretakerPowers: toggle<Power>(o.caretakerPowers, p) })} />
                    {POWER_LABELS[p]}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>由誰任命</legend>
              <Picks all={all} value={o.appointBy} onChange={(appointBy) => set({ appointBy })} />
            </fieldset>
            <fieldset>
              <legend>由誰宣告同意（沒勾就是任命即生效）</legend>
              <Picks all={all} value={o.consentBy ?? []} onChange={(consentBy) => set({ consentBy: consentBy.length ? consentBy : undefined })} />
              {!!o.consentBy?.length && <input value={o.consentLabel ?? ''} maxLength={40} onChange={(e) => set({ consentLabel: e.target.value || undefined })} placeholder="同意的程序（例：學生議會大會同意）" />}
            </fieldset>
            <fieldset>
              <legend>由誰免職</legend>
              <Picks all={all} value={o.dismissBy ?? []} onChange={(dismissBy) => set({ dismissBy: dismissBy.length ? dismissBy : undefined })} />
            </fieldset>
          </>
        )}
        <fieldset>
          <legend>這些更動要所屬機關首長背書</legend>
          <div className="checks">
            {ENDORSE_KINDS.map((k) => (
              <label key={k} className="check">
                <input type="checkbox" checked={!!o.endorse?.includes(k)} onChange={() => set({ endorse: toggle<EndorseKind>(o.endorse, k) })} />
                {ENDORSE_LABELS[k]}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>用途標記（其他模組用來找「這個角色現在是誰」）</legend>
          <div className="checks">
            {OFFICE_TAGS.map((t) => (
              <label key={t} className="check">
                <input type="checkbox" checked={!!o.tags?.includes(t)} onChange={() => set({ tags: toggle<OfficeTag>(o.tags, t) })} />
                {OFFICE_TAG_LABELS[t]}
              </label>
            ))}
          </div>
        </fieldset>
        <label>
          依據條文（選填）
          <input value={o.basis ?? ''} maxLength={200} onChange={(e) => set({ basis: e.target.value || undefined })} />
        </label>
        {prev ? (
          <label className="check">
            <input type="checkbox" checked={!!o.abolished} onChange={(e) => set({ abolished: e.target.checked || undefined })} />
            裁撤這個職位（現任者同時卸任，不能恢復）
          </label>
        ) : null}
      </div>
    </details>
  );
}

/** 勾選職位（任命者、同意者、停用同意者） */
function Picks({ all, value, onChange }: { all: Policy; value: string[]; onChange(v: string[]): void }) {
  const offices = activeOffices(all).filter((o) => !o.account && !o.tester);
  return (
    <div className="checks">
      {offices.map((o) => (
        <label key={o.id} className="check">
          <input type="checkbox" checked={value.includes(o.id)} onChange={() => onChange(value.includes(o.id) ? value.filter((x) => x !== o.id) : [...value, o.id])} />
          {officeLabel(all, o.id)}
        </label>
      ))}
    </div>
  );
}
