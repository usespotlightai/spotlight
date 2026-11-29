import type { OriginalOutcome } from '@replays/domain/services/composition';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const INSIGHTS = Symbol('REPLAYS_INSIGHTS');

export interface InsightsPort {
  acceptedChangesOf(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, RunId>>;

  originalOutcomes(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, OriginalOutcome>>;
}
