import type { LiveConfig } from '@insights/domain/value-objects/live-config.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const LIVE_CONFIGS = Symbol('INSIGHTS_LIVE_CONFIGS');

export interface LiveConfigsPort {
  of(lineId: LineId, stationId: StationId): Promise<LiveConfig | null>;
}
