import { taskComparisons } from '@replays/domain/services/replay-results';
import {
  type RegressionLimit,
  withinLimit,
} from '@replays/domain/value-objects/regression-limit';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface SearchRegressions {
  readonly searched: number | null;
  readonly heldOut: number | null;
  readonly total: number | null;
}

export const regressionsOf = (
  searched: number | null,
  heldOut: number | null,
): SearchRegressions => ({
  searched,
  heldOut,
  total:
    searched === null && heldOut === null
      ? null
      : (searched ?? 0) + (heldOut ?? 0),
});

export const NO_REGRESSIONS = regressionsOf(null, null);

export const countRegressions = (
  candidate: ReplayOutcome,
  seed: ReplayOutcome,
  runSubset: readonly RunId[],
): number =>
  taskComparisons(candidate, seed, runSubset).filter((each) => each.regressed)
    .length;

export const exceedsRegressionLimit = (
  regressions: SearchRegressions,
  threshold: ReplayThreshold | null,
): boolean =>
  threshold !== null &&
  regressions.total !== null &&
  !threshold.allows(regressions.total);

export interface RegressionLimitFacts {
  readonly maxRegressions: number | null;
  readonly exceedsRegressionLimit: boolean;
  // The limit is what the station's A/A noise allows, as the line writes none.
  readonly limitSizedToNoise: boolean;
}

export const regressionLimitOf = (
  regressions: SearchRegressions,
  limit: RegressionLimit | null,
): RegressionLimitFacts => ({
  maxRegressions: limit?.max ?? null,
  exceedsRegressionLimit:
    regressions.total !== null && !withinLimit(limit, regressions.total),
  limitSizedToNoise: limit?.kind === 'noise',
});
