import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export type RunTrigger =
  | {
      readonly kind: 'hand-over';
      readonly runId: RunId;
      readonly stationId: StationId;
    }
  // A person's words on the task, at this note.
  | { readonly kind: 'said'; readonly notePosition: number }
  | { readonly kind: 'request' };
