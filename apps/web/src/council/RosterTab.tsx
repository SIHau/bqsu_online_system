import { useState } from "react";
import {
  COUNCIL_ROLES,
  memberName,
  memberTitles,
  ROSTER_PERSON,
  sortedMembers,
} from "@bqsu/core";
import type { CouncilMember, CouncilRole, CouncilSettings } from "@bqsu/core";
import { addMember, moveMember, removeMember, updateMember } from "./edit";
import { rosterSeats } from "./hemicycle";
import { Hemicycle } from "./Hemicycle";
import { PartyDot } from "./PartyDot";
import { SaveBar, useSettingsDraft } from "./SaveBar";

/**
 * 議員名單（議事的第一頁）：上方是座位圖，下方是名單表格。
 * 能管理的人直接在表格裡改（姓名、學校帳號、黨團、委員會與召委、議會職務、次序），改完按「儲存」。
 * 人事搬過來之前全部手動維護；依使用者決定，名冊不提醒席次、委員會人數等法規條件。
 */
export function RosterTab({
  settings,
  canEdit,
  save,
  reload,
}: {
  settings: CouncilSettings;
  canEdit: boolean;
  save: (s: CouncilSettings) => Promise<void>;
  reload: () => Promise<void>;
}) {
  const { draft, setDraft, dirty, reset } = useSettingsDraft(settings);
  const shown = canEdit ? draft : settings;
  const members = sortedMembers(shown);
  const set = (patch: Partial<CouncilSettings>) =>
    setDraft({ ...draft, ...patch });
  return (
    <>
      <section className="card">
        <h2>議員名單</h2>
        <Hemicycle seats={rosterSeats(shown)} settings={shown} roster />
        {canEdit && (
          <>
            <div className="form two">
              <label>
                機關
                <input
                  value={draft.name}
                  onChange={(e) => set({ name: e.target.value })}
                />
              </label>
              <label>
                屆次
                <input
                  value={draft.term}
                  placeholder="例：第十五屆"
                  onChange={(e) => set({ term: e.target.value })}
                />
              </label>
              <label>
                法定席次
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={draft.seats}
                  disabled={draft.seatsByGrade.length > 0}
                  onChange={(e) => set({ seats: Number(e.target.value) || 0 })}
                />
              </label>
            </div>
            <p className="small muted">
              名單次序就是簽到簿與點名的預設次序。委員會勾「委員」，召集委員再勾「召委」。學校帳號
              email
              填了以後，手機投票時只有那個帳號能代表這位議員，登入就自動對上；姓名不填時，本人登入後補上
              Google 帳號的名稱。黨團與顏色在「議事設定」。
            </p>
            <p className="small muted">
              網站啟用後，名單上有 email 的人會同時帶進人事，擔任學生議員、有學生議員的權限；從名單拿掉就卸任。
              反過來，在人事任命（例：公告當選）的學生議員會自動加進名單，標「人事任命」，要在人事卸任才會拿掉。
            </p>
          </>
        )}
        {!members.length && <p className="muted">名單上還沒有人。</p>}
        <table className="table roster">
          <thead>
            <tr>
              <th>#</th>
              <th>姓名</th>
              <th>黨團</th>
              <th>委員會</th>
              <th>議會職務</th>
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {members.map((m, i) =>
              canEdit ? (
                <MemberRow
                  key={m.person}
                  settings={draft}
                  member={m}
                  index={i}
                  last={i === members.length - 1}
                  onChange={setDraft}
                />
              ) : (
                <tr key={m.person}>
                  <td className="muted">{i + 1}</td>
                  <td>{memberName(m)}</td>
                  <td>
                    <PartyDot settings={shown} party={m.party} />{" "}
                    {shown.parties.find((p) => p.id === m.party)?.name ??
                      "無黨籍"}
                  </td>
                  <td className="small">
                    {m.committees
                      .map(
                        (c) =>
                          shown.committees.find((x) => x.id === c)?.name ?? c,
                      )
                      .join("、")}
                  </td>
                  <td className="small">{memberTitles(shown, m).join("、")}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        {canEdit && <AddMember settings={draft} onAdd={setDraft} />}
      </section>
      {canEdit && (
        <SaveBar
          dirty={dirty}
          onSave={() => save(draft)}
          onReset={reset}
          reload={reload}
        />
      )}
    </>
  );
}

function toggle<T>(list: T[], x: T, on: boolean): T[] {
  return on ? [...new Set([...list, x])] : list.filter((y) => y !== x);
}

function MemberRow({
  settings,
  member: m,
  index,
  last,
  onChange,
}: {
  settings: CouncilSettings;
  member: CouncilMember;
  index: number;
  last: boolean;
  onChange: (s: CouncilSettings) => void;
}) {
  const set = (patch: Partial<CouncilMember>) =>
    onChange(updateMember(settings, m.person, patch));
  const placeholder = m.person.startsWith(ROSTER_PERSON);
  return (
    <tr>
      <td className="muted">{index + 1}</td>
      <td className="stack-cell">
        <input
          value={m.name}
          placeholder={placeholder ? "姓名（不填：本人登入後補上）" : "姓名"}
          onChange={(e) => set({ name: e.target.value })}
        />
        {m.source === "personnel" && <span className="tag muted">人事任命</span>}
        <input
          className="small"
          type="email"
          disabled={m.source === "personnel"}
          value={m.email ?? ""}
          placeholder="學校帳號 email"
          onChange={(e) =>
            set({ email: e.target.value.trim().toLowerCase() || undefined })
          }
        />
      </td>
      <td>
        <div className="row inline">
          <PartyDot settings={settings} party={m.party} />
          <select
            value={m.party ?? ""}
            onChange={(e) => set({ party: e.target.value || undefined })}
          >
            <option value="">無黨籍</option>
            {settings.parties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </td>
      <td>
        <div className="check-wrap">
          {settings.committees.map((c) => {
            const inIt = m.committees.includes(c.id);
            return (
              <div key={c.id} className="checks">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={inIt}
                    onChange={(e) =>
                      set({
                        committees: toggle(
                          m.committees,
                          c.id,
                          e.target.checked,
                        ),
                      })
                    }
                  />
                  {c.name.replace(/委員會$/, "")}
                </label>
                {inIt && (
                  <label className="check small">
                    <input
                      type="checkbox"
                      checked={m.convenes.includes(c.id)}
                      onChange={(e) =>
                        set({
                          convenes: toggle(m.convenes, c.id, e.target.checked),
                        })
                      }
                    />
                    {c.convenerTitle ?? "召委"}
                  </label>
                )}
              </div>
            );
          })}
        </div>
      </td>
      <td>
        <div className="check-wrap">
          {COUNCIL_ROLES.map((r) => (
            <label key={r.id} className="check">
              <input
                type="checkbox"
                checked={m.roles.includes(r.id)}
                onChange={(e) =>
                  set({
                    roles: toggle<CouncilRole>(m.roles, r.id, e.target.checked),
                  })
                }
              />
              {r.name}
            </label>
          ))}
        </div>
      </td>
      <td>
        <div className="row inline">
          <button
            disabled={index === 0}
            onClick={() => onChange(moveMember(settings, m.person, -1))}
            aria-label="往前"
          >
            ↑
          </button>
          <button
            disabled={last}
            onClick={() => onChange(moveMember(settings, m.person, 1))}
            aria-label="往後"
          >
            ↓
          </button>
          <button
            className="danger"
            disabled={m.source === "personnel"}
            title={m.source === "personnel" ? "人事任命的議員要在人事卸任，名單才會拿掉" : undefined}
            onClick={() =>
              confirm(`把${memberName(m)}從名單移除？`) &&
              onChange(removeMember(settings, m.person))
            }
          >
            移除
          </button>
        </div>
      </td>
    </tr>
  );
}

function AddMember({
  settings,
  onAdd,
}: {
  settings: CouncilSettings;
  onAdd: (s: CouncilSettings) => void;
}) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [party, setParty] = useState("");
  const [problem, setProblem] = useState<string>();
  const add = () => {
    const r = addMember(settings, { email, name, party });
    if (!r.ok) return setProblem(r.problem);
    setProblem(undefined);
    setEmail("");
    setName("");
    onAdd(r.value);
  };
  return (
    <div className="add-member">
      <div className="row">
        <input
          value={name}
          placeholder="姓名（可不填）"
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="grow"
          type="email"
          value={email}
          placeholder="學校帳號 email"
          onChange={(e) => setEmail(e.target.value)}
        />
        <select value={party} onChange={(e) => setParty(e.target.value)}>
          <option value="">無黨籍</option>
          {settings.parties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button className="primary" onClick={add}>
          加入議員
        </button>
      </div>
      {problem && <p className="error small">{problem}</p>}
    </div>
  );
}
