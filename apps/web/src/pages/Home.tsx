import { STANDING_LABELS } from '../access/access';
import { LoginButtons } from '../shell/Cards';
import { useShell } from '../shell/ShellContext';
import { SITE_TITLE } from '../site';

export function Home() {
  const { ready, auth, access } = useShell();
  if (!ready) return <p className="muted">載入中…</p>;
  const account = auth?.account;
  return (
    <>
      {auth?.error && <p className="notice error">{auth.error}</p>}
      {auth?.newDevice && (
        <p className="notice warn">
          這是你的帳號第一次在這台裝置登入。如果不是你本人，請到 <a href="/account">我的帳號</a> 把不認得的裝置登出。
        </p>
      )}
      {auth?.offline && <p className="notice">目前連不上伺服器：只能看這台裝置已經載入過的內容，不能修改。</p>}
      <section className="card hero">
        <h1>{SITE_TITLE}</h1>
        {account ? (
          <p>
            {account.name ?? account.email}，你好。你目前的身分是 <strong>{account.kind === 'organ' ? '機關帳號' : STANDING_LABELS[access.standing]}</strong>
            {account.grade && <>（{account.grade}）</>}。
          </p>
        ) : (
          <>
            <p>用學校的 Google 帳號登入後，就能使用學聯會的線上服務。</p>
            <LoginButtons />
          </>
        )}
      </section>
      {account && (
        <section className="card">
          <h2>我的職位</h2>
          {!access.active ? (
            <p className="muted">學聯會的機關與職位還沒啟用。</p>
          ) : access.offices.length ? (
            <ul className="list">
              {access.offices.map((o) => (
                <li key={o.id}>
                  {o.label}
                  {o.caretaker && <span className="tag">看守中</span>}
                  {o.until && <span className="muted">　任期至 {o.until.slice(0, 10)}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">目前沒有擔任任何職位。</p>
          )}
        </section>
      )}
      <section className="card">
        <h2>關於學聯會</h2>
        <p className="muted">學聯會的介紹與聯絡方式之後放在「說明頁」，勾選要顯示的段落會出現在這裡。</p>
      </section>
    </>
  );
}
