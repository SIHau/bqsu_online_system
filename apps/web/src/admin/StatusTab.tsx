import { FEATURES, officeLabel } from '@bqsu/core';
import { STANDING_LABELS } from '../access/access';
import { useShell } from '../shell/ShellContext';
import { day, when } from './api';
import type { AdminData } from './AdminPage';

const REPO = 'https://github.com/SIHau/bqsu_online_system';

/** 系統狀態：只能看（一般議員也看得到，使用者 2026-12-28） */
export function StatusTab({ data }: { data: AdminData }) {
  const { gov } = data;
  const shell = useShell();
  const version = shell.site?.version ?? {};
  const deploy = shell.google;
  return (
    <section className="card">
      <h2>系統狀態</h2>
      <dl className="facts">
        <dt>目前版本</dt>
        <dd>
          {version.sha ? (
            <>
              <a href={`${REPO}/commit/${version.sha}`} className="mono">
                {version.sha.slice(0, 7)}
              </a>
              {version.at && <>，{when(version.at)} 部署</>}
            </>
          ) : (
            <span className="muted">沒有部署資訊（本機或預覽版）</span>
          )}
        </dd>
        <dt>網站</dt>
        <dd>
          {gov.status === 'none' && '還沒啟用'}
          {gov.status === 'pending' && (
            <>
              啟用名單等待確認：還有 {gov.awaiting.length} 人沒確認，{day(gov.expiresAt)} 前沒全部確認就作廢
            </>
          )}
          {gov.status === 'active' && <>已啟用（{day(gov.activeAt)} 起）</>}
        </dd>
        <dt>測試階段</dt>
        <dd>{gov.testing ? (gov.testing.active ? `進行中，到 ${day(gov.testing.until)}` : `已在 ${day(gov.testing.until)} 結束`) : gov.status === 'none' ? '—' : '這次啟用沒有測試階段'}</dd>
        <dt>登入設定</dt>
        <dd>
          {deploy ? (
            <>
              部署設定的 Google 用戶端 <span className="mono small">…{deploy.clientIds[0].slice(-24)}</span>，學校網域 {deploy.hostedDomains.join('、') || '（沒有限制）'}
            </>
          ) : (
            <span className="warn">部署設定沒有 Google 用戶端，網站上不能登入</span>
          )}
          {data.me?.loginMismatch && <p className="notice warn">部署設定的登入設定和啟用時記下的不同，請到「啟用」分頁按「採用新的登入設定」。</p>}
        </dd>
        <dt>開放功能</dt>
        <dd>
          {FEATURES.map((f) => (
            <span key={f.id} className={shell.open.includes(f.id) ? 'tag' : 'tag muted'}>
              {f.label}：{shell.open.includes(f.id) ? '開放' : '還沒開放'}
            </span>
          ))}
        </dd>
        <dt>我的身分</dt>
        <dd>
          {STANDING_LABELS[shell.access.standing]}
          {data.me?.roles.offices.length ? `：${data.me.roles.offices.map((o) => (gov.policy ? officeLabel(gov.policy, o.office) : o.label)).join('、')}` : ''}
          {!gov.policy && <span className="muted small">（網站還沒啟用，登入的人暫時都能用所有功能）</span>}
        </dd>
      </dl>
    </section>
  );
}
