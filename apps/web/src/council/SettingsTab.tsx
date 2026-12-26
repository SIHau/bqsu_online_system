import { useState } from 'react';
import { partyColor, ruleText, SITTING_KIND_NAMES } from '@bqsu/core';
import type { Committee, CouncilSettings, PassRule, QuorumRule, SittingKind } from '@bqsu/core';
import { addCommittee, addParty, removeCommittee, removeParty, setPartyColor } from './edit';
import { SaveBar, useSettingsDraft } from './SaveBar';

/**
 * 議事設定：名稱與屆次、席次、法定人數、表決門檻、委員會、黨團（含顏色）。
 * 規則都可以改；程式裡只有板中的預設值。特別門檻（例：三分之二）不在這裡設定，開會時由主席現場確認。
 */
export function SettingsTab({ settings, save, reload }: { settings: CouncilSettings; save: (s: CouncilSettings) => Promise<void>; reload: () => Promise<void> }) {
  const { draft, setDraft, dirty, reset } = useSettingsDraft(settings);
  const set = (patch: Partial<CouncilSettings>) => setDraft({ ...draft, ...patch });
  return (
    <>
      <section className="card">
        <h2>基本</h2>
        <div className="form">
          <label>
            名稱
            <input value={draft.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
          <label>
            屆次
            <input value={draft.term} placeholder="例：第十五屆" onChange={(e) => set({ term: e.target.value })} />
          </label>
          <label>
            新會議的預設時間
            <input type="time" value={draft.defaultTime} onChange={(e) => set({ defaultTime: e.target.value })} />
          </label>
        </div>
        <p className="small muted">屆次之後會從人事的任期自動帶入。</p>
      </section>

      <section className="card">
        <h2>席次</h2>
        <div className="form">
          <label>
            法定席次
            <input type="number" min={0} max={500} value={draft.seats} disabled={draft.seatsByGrade.length > 0} onChange={(e) => set({ seats: Number(e.target.value) || 0 })} />
          </label>
        </div>
        <p className="small muted">分年級時，法定席次是各年級加總；名冊依年級算從缺。</p>
        {draft.seatsByGrade.map((g, i) => (
          <div key={i} className="row">
            <input value={g.grade} placeholder="年級，例：高一" onChange={(e) => set({ seatsByGrade: draft.seatsByGrade.map((x, j) => (j === i ? { ...x, grade: e.target.value } : x)) })} />
            <input type="number" min={0} max={500} value={g.seats} onChange={(e) => set({ seatsByGrade: draft.seatsByGrade.map((x, j) => (j === i ? { ...x, seats: Number(e.target.value) || 0 } : x)) })} />
            <span>席</span>
            <button className="danger" onClick={() => set({ seatsByGrade: draft.seatsByGrade.filter((_, j) => j !== i) })}>
              刪除
            </button>
          </div>
        ))}
        <button onClick={() => set({ seatsByGrade: [...draft.seatsByGrade, { grade: '', seats: 0 }] })}>分年級：加一個年級</button>
      </section>

      <section className="card">
        <h2>法定人數</h2>
        <p className="small muted">以現任人數為基準。人數不足時開會畫面只提醒，不擋表決。</p>
        {(Object.keys(SITTING_KIND_NAMES) as SittingKind[]).map((k) => (
          <RatioEditor key={k} label={SITTING_KIND_NAMES[k]} rule={draft.quorum[k]} onChange={(r) => set({ quorum: { ...draft.quorum, [k]: r } })} />
        ))}
      </section>

      <section className="card">
        <h2>表決門檻</h2>
        {(['plenary', 'committee'] as const).map((k) => (
          <PassEditor key={k} label={k === 'plenary' ? '大會（常務、臨時會議）' : '委員會會議'} rule={draft.pass[k]} onChange={(r) => set({ pass: { ...draft.pass, [k]: r } })} />
        ))}
        <p className="small muted">需要特別門檻（例：三分之二）的議案，開會時由主席現場確認。</p>
      </section>

      <Committees settings={draft} onChange={setDraft} />
      <Parties settings={draft} onChange={setDraft} />
      <SaveBar dirty={dirty} onSave={() => save(draft)} onReset={reset} reload={reload} />
    </>
  );
}

function Fraction({ n, d, onChange }: { n: number; d: number; onChange: (n: number, d: number) => void }) {
  return (
    <span className="row inline">
      <input type="number" min={1} max={100} value={d} size={3} onChange={(e) => onChange(n, Math.max(1, Number(e.target.value) || 1))} aria-label="分母" />
      分之
      <input type="number" min={0} max={100} value={n} size={3} onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0), d)} aria-label="分子" />
    </span>
  );
}

function RatioEditor({ label, rule, onChange }: { label: string; rule: QuorumRule; onChange: (r: QuorumRule) => void }) {
  return (
    <div className="editor">
      <div className="row">
        <strong className="grow">{label}</strong>
        <span>達現任人數</span>
        <Fraction n={rule.n} d={rule.d} onChange={(n, d) => onChange({ ...rule, n, d })} />
      </div>
      {rule.n > rule.d && <p className="error small">分子不能大於分母</p>}
      <input className="full" value={rule.basis} placeholder="依據，例：學生議會組織法第二十條" onChange={(e) => onChange({ ...rule, basis: e.target.value })} />
    </div>
  );
}

function PassEditor({ label, rule, onChange }: { label: string; rule: PassRule; onChange: (r: PassRule) => void }) {
  return (
    <div className="editor">
      <div className="row">
        <strong className="grow">{label}</strong>
        <span>出席</span>
        <Fraction n={rule.n} d={rule.d} onChange={(n, d) => onChange({ ...rule, n, d })} />
        <span>以上同意</span>
      </div>
      <label className="check">
        <input type="checkbox" checked={rule.yesMoreThanNo} onChange={(e) => onChange({ ...rule, yesMoreThanNo: e.target.checked })} />
        且同意要多於不同意
      </label>
      {rule.n > rule.d ? <p className="error small">分子不能大於分母</p> : <p className="small muted">顯示為：{ruleText(rule)}</p>}
      <input className="full" value={rule.basis} placeholder="依據" onChange={(e) => onChange({ ...rule, basis: e.target.value })} />
    </div>
  );
}

function Committees({ settings, onChange }: { settings: CouncilSettings; onChange: (s: CouncilSettings) => void }) {
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();
  const set = (id: string, patch: Partial<Committee>) => onChange({ ...settings, committees: settings.committees.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  return (
    <section className="card">
      <h2>委員會</h2>
      {settings.committees.map((c) => (
        <div key={c.id} className="row">
          <input className="grow" value={c.name} onChange={(e) => set(c.id, { name: e.target.value })} />
          <select value={c.kind} onChange={(e) => set(c.id, { kind: e.target.value as Committee['kind'] })}>
            <option value="standing">常設</option>
            <option value="special">特種</option>
          </select>
          <label className="small">
            召委
            <input type="number" min={0} max={20} size={2} value={c.conveners} onChange={(e) => set(c.id, { conveners: Number(e.target.value) || 0 })} />名
          </label>
          <input size={6} value={c.convenerTitle ?? ''} placeholder="召委稱呼" onChange={(e) => set(c.id, { convenerTitle: e.target.value || undefined })} />
          <button className="danger" onClick={() => confirm(`刪除${c.name}？名冊上的委員與召委會一起拿掉。`) && onChange(removeCommittee(settings, c.id))}>
            刪除
          </button>
        </div>
      ))}
      <div className="row">
        <input className="grow" value={name} placeholder="新的委員會名稱" onChange={(e) => setName(e.target.value)} />
        <button
          onClick={() => {
            const r = addCommittee(settings, name);
            if (!r.ok) return setProblem(r.problem);
            setProblem(undefined);
            setName('');
            onChange(r.value);
          }}
        >
          新增委員會
        </button>
      </div>
      {problem && <p className="error small">{problem}</p>}
      <p className="small muted">委員會的委員與召委在「名冊」設定。</p>
    </section>
  );
}

function Parties({ settings, onChange }: { settings: CouncilSettings; onChange: (s: CouncilSettings) => void }) {
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();
  return (
    <section className="card">
      <h2>黨團與政團</h2>
      <p className="small muted">顏色用在座位圖、名冊與投影畫面。沒有選顏色時自動配色。</p>
      {settings.parties.map((p) => (
        <div key={p.id} className="row">
          <input type="color" value={partyColor(settings, p.id)} onChange={(e) => onChange(setPartyColor(settings, p.id, e.target.value))} aria-label={`${p.name}的顏色`} />
          <input className="grow" value={p.name} onChange={(e) => onChange({ ...settings, parties: settings.parties.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)) })} />
          {p.color ? (
            <button onClick={() => onChange(setPartyColor(settings, p.id, ''))}>改回自動配色</button>
          ) : (
            <span className="small muted">自動配色</span>
          )}
          <button className="danger" onClick={() => confirm(`刪除${p.name}？名冊上的成員會改成無黨團。`) && onChange(removeParty(settings, p.id))}>
            刪除
          </button>
        </div>
      ))}
      <div className="row">
        <input className="grow" value={name} placeholder="新的黨團或政團名稱" onChange={(e) => setName(e.target.value)} />
        <button
          onClick={() => {
            const r = addParty(settings, name);
            if (!r.ok) return setProblem(r.problem);
            setProblem(undefined);
            setName('');
            onChange(r.value);
          }}
        >
          新增黨團
        </button>
      </div>
      {problem && <p className="error small">{problem}</p>}
    </section>
  );
}
