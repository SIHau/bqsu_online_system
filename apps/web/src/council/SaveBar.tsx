import { useEffect, useState } from 'react';
import type { CouncilSettings } from '@bqsu/core';
import { CouncilError } from './api';
import { useBusy } from './hooks';

/** 議事設定的草稿：改完按「儲存」整份送出；伺服器上的版本變了就重新開始 */
export function useSettingsDraft(settings: CouncilSettings) {
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);
  return { draft, setDraft, dirty, reset: () => setDraft(settings) };
}

export function SaveBar({ dirty, onSave, onReset, reload }: { dirty: boolean; onSave: () => Promise<void>; onReset: () => void; reload: () => Promise<void> }) {
  const { busy, error, run } = useBusy();
  const [conflict, setConflict] = useState(false);
  const save = () =>
    run('save', async () => {
      try {
        await onSave();
        setConflict(false);
      } catch (e) {
        if (e instanceof CouncilError && e.status === 409) setConflict(true);
        throw e;
      }
    });
  if (!dirty && !error) return null;
  return (
    <div className="savebar">
      {error && <p className="notice error">{error}</p>}
      <div className="row">
        {dirty && <span className="grow small">有還沒儲存的修改</span>}
        {conflict ? (
          <button className="primary" onClick={() => void run('reload', async () => (setConflict(false), await reload()))}>
            載入最新的內容
          </button>
        ) : (
          <>
            <button disabled={!!busy || !dirty} onClick={onReset}>
              放棄修改
            </button>
            <button className="primary" disabled={!!busy || !dirty} onClick={() => void save()}>
              {busy ? '儲存中…' : '儲存'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
