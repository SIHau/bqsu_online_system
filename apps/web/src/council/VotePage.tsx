import { useState } from 'react';
import { CHOICES, finalResult, itemLabel, presentList, sittingName, VOTE_METHODS } from '@bqsu/core';
import type { Choice, Sitting, Vote } from '@bqsu/core';
import { LoginButtons } from '../shell/Cards';
import { useShell } from '../shell/ShellContext';
import { CHOICE_COLORS, CHOICE_NAMES } from './hemicycle';
import { useBusy, useCouncilApi } from './hooks';
import { useRoom } from './room';

/**
 * 手機投票：每個機關固定一個網址（/vote/<機關>），跟著這個機關正在開的會走。
 * 議員用學校帳號登入後簽到、投票；請假時可以委託另一位議員，受託人在這裡分開投「自己的票」和「代某某的票」。
 */
export function VotePage({ organ }: { organ: string }) {
  const { auth } = useShell();
  const api = useCouncilApi();
  const room = useRoom(organ);
  const { busy, error, run } = useBusy();
  const { data, sitting } = room;
  if (!auth?.token)
    return (
      <section className="card center">
        <h1>手機投票</h1>
        <p>請用學校帳號登入。</p>
        <LoginButtons />
      </section>
    );
  if (room.error && !data) return <p className="notice error">{room.error}</p>;
  if (!data || sitting === undefined) return <p className="muted">載入中…</p>;
  const { settings, me } = data;
  const head = (
    <header className="vote-head">
      <strong>{settings.name}</strong>
      <span className={room.connected ? 'small muted' : 'small warn'}>{room.connected ? '即時更新中' : '連線中斷，自動重試'}</span>
    </header>
  );
  if (!sitting)
    return (
      <div className="vote-page">
        {head}
        <section className="card center">
          <p>目前沒有正在開的會。</p>
          <p className="small muted">開會後這一頁會自動更新。</p>
        </section>
      </div>
    );
  const act = (type: string, body: Record<string, unknown> = {}) =>
    run(type, async () => {
      const next = await api.act(organ, sitting.id, type, body);
      if (next) room.setSitting(next);
    });
  const mine = sitting.roll.find((r) => r.person === me);
  const a = me ? sitting.attendance[me] : undefined;
  const name = (p: string) => sitting.roll.find((r) => r.person === p)?.name ?? p;
  const vote = sitting.items.flatMap((i) => i.votes).find((v) => v.status === 'open' && v.phone);
  const item = vote ? sitting.items.find((i) => i.votes.includes(vote)) : sitting.items.find((i) => i.id === sitting.current);
  const delegators = Object.entries(sitting.attendance)
    .filter(([, x]) => x.status === 'leave' && x.proxy === me)
    .map(([p]) => p);

  return (
    <div className="vote-page">
      {head}
      <section className="card">
        <h1>{sittingName(settings, sitting)}</h1>
        {!mine ? (
          <p className="notice">你不在這場會議的名單上，只能看進度。名冊上的學校帳號要和你登入的帳號相同。</p>
        ) : a?.status === 'present' ? (
          <p className="tag">已簽到</p>
        ) : a?.status === 'leave' ? (
          <p>
            已請假{a.proxy ? `，委託 ${name(a.proxy)} 代為投票` : ''}。
          </p>
        ) : (
          <button className="primary big" disabled={!!busy} onClick={() => void act('council.attend.signin')}>
            簽到
          </button>
        )}
        {mine && a?.status !== 'present' && <Proxy sitting={sitting} me={me!} busy={!!busy} act={act} />}
        {delegators.length > 0 && <p className="small">受 {delegators.map(name).join('、')} 委託代為投票（人事案與無記名投票不能代理）。</p>}
        {error && <p className="notice error">{error}</p>}
      </section>

      {item && (
        <section className="card">
          <p className="small muted">{itemLabel(sitting, item)}</p>
          <p>{item.title}</p>
          {vote && me ? (
            <Ballot vote={vote} me={me} name={name} present={presentList(sitting, sitting.roll).includes(me)} busy={!!busy} act={act} />
          ) : (
            <p className="muted">目前沒有開放手機投票的表決。</p>
          )}
          {item.votes
            .filter((v) => v.status === 'declared')
            .map((v) => (
              <p key={v.id} className="small">
                <strong>決議：</strong>
                {finalResult(v)?.text}
              </p>
            ))}
        </section>
      )}
    </div>
  );
}

function Proxy({ sitting, me, busy, act }: { sitting: Sitting; me: string; busy: boolean; act: (t: string, b?: Record<string, unknown>) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [proxy, setProxy] = useState('');
  const current = sitting.attendance[me]?.proxy;
  const others = sitting.roll.filter((r) => r.person !== me && sitting.attendance[r.person]?.status !== 'leave');
  if (current) return <button disabled={busy} onClick={() => void act('council.attend.proxy', { proxy: '' })}>取消委託</button>;
  if (!open) return <button className="link" onClick={() => setOpen(true)}>不能到場？請假並委託代理投票</button>;
  return (
    <div className="row">
      <select value={proxy} onChange={(e) => setProxy(e.target.value)}>
        <option value="">選擇受託的議員</option>
        {others.map((r) => (
          <option key={r.person} value={r.person}>
            {r.name}
          </option>
        ))}
      </select>
      <button className="primary" disabled={busy || !proxy} onClick={() => void act('council.attend.proxy', { proxy })}>
        請假並委託
      </button>
      <p className="small muted">代理算出席；人事案與無記名投票不能代理。你自己到場簽到，委託就失效。</p>
    </div>
  );
}

/** 投票按鈕：自己一組、每位委託人各一組 */
function Ballot({ vote: v, me, name, present, busy, act }: { vote: Vote; me: string; name: (p: string) => string; present: boolean; busy: boolean; act: (t: string, b?: Record<string, unknown>) => Promise<void> }) {
  const secret = VOTE_METHODS.find((m) => m.id === v.method)!.secret;
  const forList = [me, ...Object.entries(v.proxies).filter(([, to]) => to === me).map(([p]) => p)].filter((p) => v.eligible.includes(p) && !(p === me && v.proxies[me]));
  return (
    <>
      <p>
        <strong>{v.question || '表決'}</strong>
      </p>
      <p className="small muted">{secret ? '無記名投票：投了就不能改，誰投過不公開。' : '記名表決：截止前可以改票，以最後一次為準。'}</p>
      {!forList.length && <p className="notice">{present ? '你委託了別人代投。' : '你不在這次表決的出席名單（開始表決後才簽到的不能投這一次）。'}</p>}
      {forList.map((p) => {
        const done = secret ? v.voted.includes(p) : !!v.ballots[p];
        const mineChoice = v.ballots[p]?.choice;
        return (
          <div key={p} className="ballot">
            {p !== me && <p className="small">代 {name(p)} 投票</p>}
            {secret && done ? (
              <p className="tag">已投票</p>
            ) : (
              <div className="choices">
                {CHOICES.map((c: Choice) => (
                  <button
                    key={c}
                    className={mineChoice === c ? 'choice on' : 'choice'}
                    style={{ borderColor: CHOICE_COLORS[c], ...(mineChoice === c ? { background: CHOICE_COLORS[c], color: '#fff' } : { color: CHOICE_COLORS[c] }) }}
                    disabled={busy}
                    onClick={() => (!secret || confirm(`確定投「${CHOICE_NAMES[c]}」？無記名投票投了就不能改。`)) && void act('council.vote.cast', { voteId: v.id, choice: c, ...(p !== me ? { for: p } : {}) })}
                  >
                    {CHOICE_NAMES[c]}
                  </button>
                ))}
              </div>
            )}
            {!secret && done && <p className="small muted">目前：{CHOICE_NAMES[mineChoice!]}</p>}
          </div>
        );
      })}
    </>
  );
}
