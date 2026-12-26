import { partyColor } from '@bqsu/core';
import type { CouncilSettings } from '@bqsu/core';

/** 黨團顏色的小圓點（座位圖、名冊、投影畫面用同一個顏色） */
export function PartyDot({ settings, party }: { settings: Pick<CouncilSettings, 'parties'>; party?: string }) {
  const name = settings.parties.find((p) => p.id === party)?.name ?? '無黨團';
  return <span className="dot" style={{ background: partyColor(settings, party) }} title={name} aria-label={name} />;
}
