import type { CorrectionPattern } from '@maintenance/domain/aggregates/correction-pattern.aggregate';

export interface MaintenanceMeasures {
  readonly filed: number;
  readonly dismissed: number;
  readonly merged: number;
  readonly closed: number;
  readonly caught: number;
  readonly checked: number;
}

const sumOf = (values: readonly number[]): number =>
  values.reduce((sum, each) => sum + each, 0);

export const maintenanceMeasures = (
  patterns: readonly CorrectionPattern[],
): MaintenanceMeasures => {
  const tallies = patterns.flatMap((each) =>
    each.historyCheck ? [each.historyCheck.tally] : [],
  );

  return {
    filed: sumOf(patterns.map((each) => each.history.filed)),
    dismissed: sumOf(patterns.map((each) => each.history.dismissed)),
    merged: sumOf(patterns.map((each) => each.history.merged)),
    closed: sumOf(patterns.map((each) => each.history.closed)),
    caught: sumOf(tallies.map((each) => each.caught)),
    checked: sumOf(
      tallies.map((each) => each.caught + each.missed + each.tooWide),
    ),
  };
};
