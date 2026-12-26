import { useState } from 'react';
import { signOutEverywhere } from '../auth';
import { MAX_MAIN_NAV, navChoices } from '../shell/routes';
import { useShell } from '../shell/ShellContext';
import { THEME_LABELS, useTheme } from '../shell/theme';
import type { ThemeChoice } from '../shell/theme';

const when = (iso: string) => new Date(iso).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 我的帳號：登入的帳號、登入過的裝置（察覺帳號被盜用、登出不認得的裝置、改裝置名稱）、
 * 主選單自訂、我的修改紀錄，以及收在「進階」的身分碼。
 */
export function Account() {
  const shell = useShell();
  const { auth, env, logout, refresh } = shell;
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<{ id: string; label: string }>();
  const account = auth?.account;
  if (!auth || !account) return null;
  const devices = account.devices ?? [];
  const offline = !!auth.offline;

  const run = async (key: string, f: () => Promise<void>) => {
    setBusy(key);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(undefined);
    }
  };

  const signOutDevice = (id: string) =>
    run(id, async () => {
      await env.api.signOutDevice(auth.token!, id);
      await refresh();
    });

  const saveLabel = () =>
    editing &&
    run(`rename:${editing.id}`, async () => {
      await env.api.renameDevice(auth.token!, editing.id, editing.label);
      setEditing(undefined);
      await refresh();
    });

  const everywhere = () => {
    if (!confirm('所有裝置（包含這台）都會登出，之後要重新登入。確定嗎？')) return;
    void run('all', async () => {
      await signOutEverywhere(env, auth);
      await refresh();
    });
  };

  return (
    <>
      {offline && <p className="notice">目前連不上伺服器，這一頁不能修改。</p>}
      {error && <p className="notice error">{error}</p>}
      <section className="card">
        <h1>我的帳號</h1>
        <dl className="facts">
          <dt>姓名</dt>
          <dd>{account.name ?? '—'}</dd>
          <dt>{account.kind === 'organ' ? '機關帳號' : '學校帳號'}</dt>
          <dd>{account.email ?? '—'}</dd>
          {account.studentId && (
            <>
              <dt>學號</dt>
              <dd>
                {account.studentId}
                {account.grade && `（${account.grade}）`}
              </dd>
            </>
          )}
        </dl>
        <div className="row">
          <button onClick={() => void logout()}>登出這台裝置</button>
          {auth.shared && <span className="tag">公用電腦：關掉分頁就登出</span>}
        </div>
      </section>

      <section className="card">
        <h2>登入過的裝置</h2>
        <p className="muted">每次修改都會記下是哪台裝置做的。看到不認得的裝置，請把它登出、改 Google 密碼，並通知學聯會。</p>
        <ul className="list devices">
          {devices.map((d) => (
            <li key={d.id}>
              <div className="grow">
                {editing?.id === d.id ? (
                  <form
                    className="row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveLabel();
                    }}
                  >
                    <input value={editing.label} maxLength={60} autoFocus aria-label="裝置名稱" onChange={(e) => setEditing({ id: d.id, label: e.target.value })} />
                    <button className="primary" disabled={!editing.label.trim() || busy === `rename:${d.id}`}>
                      儲存
                    </button>
                    <button type="button" onClick={() => setEditing(undefined)}>
                      取消
                    </button>
                  </form>
                ) : (
                  <>
                    <strong>{d.label}</strong>
                    {d.id === auth.device.id && <span className="tag">這台裝置</span>}
                    {d.shared && <span className="tag muted">公用電腦</span>}
                    {d.signedOutAt && <span className="tag muted">已登出</span>}
                  </>
                )}
                <div className="muted small">
                  第一次 {when(d.firstSeen)}・最近 {when(d.lastSeen)}
                </div>
              </div>
              {!offline && editing?.id !== d.id && (
                <div className="row">
                  <button onClick={() => setEditing({ id: d.id, label: d.label })}>改名稱</button>
                  {d.id !== auth.device.id && !d.signedOutAt && (
                    <button disabled={busy === d.id} onClick={() => void signOutDevice(d.id)}>
                      登出這台
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        {!offline && (
          <button className="danger" disabled={busy === 'all'} onClick={everywhere}>
            全部裝置都登出
          </button>
        )}
      </section>

      <NavSettings disabled={offline} />

      <section className="card">
        <h2>我的修改紀錄</h2>
        <p className="muted">你做過的每一筆修改（時間、哪台裝置）會列在這裡，發現不是你做的請馬上通知學聯會。各系統搬過來之後開始記錄。</p>
      </section>

      <ThemeSettings />

      <details className="card">
        <summary>進階</summary>
        <dl className="facts">
          <dt>身分碼</dt>
          <dd className="mono">{account.actor}</dd>
          <dt>這台裝置代碼</dt>
          <dd className="mono">{auth.device.id}</dd>
        </dl>
      </details>
    </>
  );
}

/** 自訂主選單：挑最多 4 個放在手機下方與頁首最前面，其餘放「更多」 */
function NavSettings({ disabled }: { disabled: boolean }) {
  const { access, open, mainNav, setMainNav } = useShell();
  const choices = navChoices(access, open);
  const [picked, setPicked] = useState<string[]>(() => mainNav.filter((id) => choices.some((c) => c.id === id)));
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | string>('idle');
  if (choices.length <= 1) return null;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < MAX_MAIN_NAV ? [...p, id] : p));
  const save = async (nav: string[] | undefined) => {
    setState('saving');
    try {
      await setMainNav(nav);
      setState('saved');
    } catch (e) {
      setState(message(e));
    }
  };
  return (
    <section className="card">
      <h2>主選單</h2>
      <p className="muted">挑最多 {MAX_MAIN_NAV} 個，依點選順序排在選單最前面；其餘放在「更多」。設定跟著帳號，換裝置也一樣。</p>
      <div className="chips">
        {choices.map((c) => {
          const n = picked.indexOf(c.id);
          return (
            <button key={c.id} className={`chip${n >= 0 ? ' on' : ''}`} disabled={disabled} onClick={() => toggle(c.id)}>
              {n >= 0 && <span className="chip-n">{n + 1}</span>}
              {c.label}
            </button>
          );
        })}
      </div>
      <div className="row">
        <button className="primary" disabled={disabled || state === 'saving'} onClick={() => void save(picked)}>
          儲存
        </button>
        <button disabled={disabled || state === 'saving'} onClick={() => void save(undefined)}>
          恢復預設
        </button>
        {state === 'saved' && <span className="muted">已儲存</span>}
        {state !== 'idle' && state !== 'saving' && state !== 'saved' && <span className="error">{state}</span>}
      </div>
    </section>
  );
}

/** 外觀：深色、淺色或跟隨系統；存在這台裝置，頁首的按鈕也能切換 */
function ThemeSettings() {
  const [theme, setTheme] = useTheme();
  return (
    <section className="card">
      <h2>外觀</h2>
      <div className="chips" role="radiogroup" aria-label="外觀">
        {(Object.keys(THEME_LABELS) as ThemeChoice[]).map((t) => (
          <button key={t} role="radio" aria-checked={theme === t} className={`chip${theme === t ? ' on' : ''}`} onClick={() => setTheme(t)}>
            {THEME_LABELS[t]}
          </button>
        ))}
      </div>
      <p className="muted small">只影響這台裝置。也可以按頁首右上角的圖示切換。</p>
    </section>
  );
}
