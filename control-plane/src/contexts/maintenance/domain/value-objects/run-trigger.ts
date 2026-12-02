import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// What a run was ordered on: a hand-over, when a run at another station passed the task to it, or a request, when a person, a pull request or the line brought the task there.
export type RunTrigger =
  | {
      readonly kind: 'hand-over';
      readonly runId: RunId;
      readonly stationId: StationId;
    }
  | { readonly kind: 'request' };
