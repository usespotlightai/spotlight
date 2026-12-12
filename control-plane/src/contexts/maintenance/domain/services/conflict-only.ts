import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';

// Whether a correction faults its run only because the branch conflicts with its base: every mistake its classification names is in the branch's merge with the base, none in the change. Rebasing is the run's work, so it still faults the run, but neither a replay, which starts from a fixed base, nor a judge reading the run's own change can meet that conflict (R11-P3-47).
export const conflictsOnlyWithBase = (
  correction: Pick<Correction, 'faultsItsRun' | 'classification'>,
): boolean => {
  const { classification } = correction;

  return (
    correction.faultsItsRun &&
    classification?.verdict === 'pattern' &&
    classification.patterns.every(
      (each) => (each.concerns ?? 'change') === 'base-conflict',
    )
  );
};

// The runs corrections fault, and of those, the runs every faulting correction faults only for a conflict with the base: one finding in the change itself makes the run's fault its own work's.
export const conflictOnlyRunsOf = (
  corrections: readonly Pick<
    Correction,
    'runId' | 'faultsItsRun' | 'classification'
  >[],
): ReadonlySet<string> => {
  const faulting = corrections.filter((each) => each.faultsItsRun);
  const inTheChange = new Set(
    faulting
      .filter((each) => !conflictsOnlyWithBase(each))
      .map((each) => each.runId.value),
  );

  return new Set(
    faulting
      .map((each) => each.runId.value)
      .filter((each) => !inTheChange.has(each)),
  );
};
