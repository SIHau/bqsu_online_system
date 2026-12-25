import { useState } from 'react';
import { useShell } from './ShellContext';

/** 登入按鈕組：學校帳號、機關帳號，加上「這是公用電腦」 */
export function LoginButtons() {
  const { login, google } = useShell();
  const [shared, setShared] = useState(false);
  if (!google) return <p className="warn">網站還沒設定 Google 登入（部署設定 GOOGLE_CLIENT_ID）。</p>;
  return (
    <div className="login-buttons">
      <div className="row">
        <button className="primary" onClick={() => login({ shared })}>
          用學校帳號登入
        </button>
        <button onClick={() => login({ purpose: 'organ', shared })}>機關帳號登入</button>
      </div>
      <label className="check">
        <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
        這是公用電腦（學生會辦公室、電腦教室）：關掉分頁就登出
      </label>
    </div>
  );
}

/** 要登入才看得到的頁面 */
export function LoginCard({ title }: { title: string }) {
  return (
    <section className="card center">
      <h1>{title}</h1>
      <p>請用學校的 Google 帳號登入。只有學生帳號和登記過的機關帳號可以登入。</p>
      <LoginButtons />
    </section>
  );
}

export function ForbiddenCard({ title }: { title: string }) {
  return (
    <section className="card center">
      <h1>{title}</h1>
      <p>這一頁只有幹部看得到。</p>
    </section>
  );
}

export function NotFoundCard() {
  return (
    <section className="card center">
      <h1>找不到這一頁</h1>
      <p>
        <a href="/">回首頁</a>
      </p>
    </section>
  );
}
