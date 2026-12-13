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

// The happening a line reacts to when a pull request conflicts with its base branch.
const BASE_CONFLICT_HAPPENING = 'github.pull_request.conflicted';

// Whether the line moved the run's work back for a conflict with the base, by the happening its rule reacted to (R11-P3-49).
const returnedForBaseConflict = (happening: string | null): boolean =>
  happening === BASE_CONFLICT_HAPPENING;

// The runs sent back only for a conflict with the base: every faulting correction of the run names only that conflict, or no correction faults it or may yet, and the line moved its work back for that conflict. One finding in the change itself makes the run's fault its own work's.
export const conflictOnlyRunsOf = (
  corrections: readonly Pick<
    Correction,
    'runId' | 'faultsItsRun' | 'classification' | 'awaitsClassification'
  >[],
  lineReturns: ReadonlyMap<string, string | null> = new Map(),
): ReadonlySet<string> => {
  const faulting = corrections.filter((each) => each.faultsItsRun);
  const inTheChange = new Set(
    faulting
      .filter((each) => !conflictsOnlyWithBase(each))
      .map((each) => each.runId.value),
  );
  const faulted = new Set(faulting.map((each) => each.runId.value));
  // A correction grouping has yet to classify may still fault the change: until it does, the run is on neither side as one awaiting, not as conflict-only.
  const mayFault = new Set([
    ...faulted,
    ...corrections
      .filter((each) => each.awaitsClassification)
      .map((each) => each.runId.value),
  ]);
  const movedBackForConflict = [...lineReturns]
    .filter(
      ([run, happening]) =>
        !mayFault.has(run) && returnedForBaseConflict(happening),
    )
    .map(([run]) => run);

  return new Set([
    ...[...faulted].filter((each) => !inTheChange.has(each)),
    ...movedBackForConflict,
  ]);
};
