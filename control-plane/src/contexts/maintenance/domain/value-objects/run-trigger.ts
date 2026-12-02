import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export type RunTrigger =
  | {
      readonly kind: 'hand-over';
      readonly runId: RunId;
      readonly stationId: StationId;
    }
  | { readonly kind: 'request' };
