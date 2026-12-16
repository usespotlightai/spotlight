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

  // The runs whose work came back to their station, by Insights' station-success rule.
  cameBackOf(runs: readonly RunId[]): Promise<ReadonlySet<string>>;

  // Each run's number among its task's runs at its station; 1 for the first.
  runNumbersOf(runs: readonly RunId[]): Promise<ReadonlyMap<string, number>>;

  // Each run's later runs of its task at its station.
  laterRunsOf(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, readonly string[]>>;
}
