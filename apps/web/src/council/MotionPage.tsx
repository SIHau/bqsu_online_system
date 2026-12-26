import { itemLabel } from '@bqsu/core';
import { useCouncilApi, useLoad } from './hooks';
import { motionDoc } from './motion';

/** 議案關係文書：照樣張排版，用瀏覽器列印或另存 PDF */
export function MotionPage({ organ, id, itemId }: { organ: string; id: string; itemId: string }) {
  const api = useCouncilApi();
  const { data, error } = useLoad(async () => {
    const [o, s] = await Promise.all([api.organ(organ), api.sitting(organ, id)]);
    return { settings: o.settings, sitting: s };
  }, [api, organ, id]);
  if (error) return <p className="notice error">{error}</p>;
  if (!data) return <p className="muted">載入中…</p>;
  const item = data.sitting.items.find((i) => i.id === itemId);
  if (!item) return <p className="notice">找不到這個議案。</p>;
  const d = motionDoc(data.settings, item);
  return (
    <>
      <div className="no-print row">
        <a href={`/council/${organ}/sittings/${id}`}>← 回到會議</a>
        <span className="grow small muted">{itemLabel(data.sitting, item)}</span>
        <button className="primary" onClick={() => print()}>
          列印／另存 PDF
        </button>
      </div>
      <article className="motion">
        <p className="motion-header">{d.header}</p>
        <h1>{d.title}</h1>
        <p className="hang3">案由：{d.subject}</p>
        {d.explanation.length > 0 && (
          <>
            <p className="motion-label">說明：</p>
            {d.explanation.map((l, i) => (
              <p key={i} className="hang-item">
                {l}
              </p>
            ))}
          </>
        )}
        {d.cosignerRows.length ? (
          <div className="motion-sign">
            <p>提案人：{d.proposer}</p>
            {d.cosignerRows.map((row, i) => (
              <p key={i} className={i ? 'cont' : ''}>
                {i === 0 ? '連署人：' : ''}
                {row.join('　　')}
              </p>
            ))}
          </div>
        ) : (
          <p className="motion-sign right">提案人：{d.proposer}</p>
        )}
      </article>
    </>
  );
}
