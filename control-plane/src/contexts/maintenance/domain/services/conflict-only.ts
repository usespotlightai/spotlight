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

type CorrectionOfRun = Pick<
  Correction,
  'runId' | 'faultsItsRun' | 'classification' | 'awaitsClassification'
>;

// A correction grouping has yet to classify may still fault the change: until it does, the run is on neither side as one awaiting, not as conflict-only.
const mayFaultOf = (
  corrections: readonly CorrectionOfRun[],
): ReadonlySet<string> =>
  new Set(
    corrections
      .filter((each) => each.faultsItsRun || each.awaitsClassification)
      .map((each) => each.runId.value),
  );

const movedForConflict = (
  moves: ReadonlyMap<string, string | null>,
  mayFault: ReadonlySet<string>,
): string[] =>
  [...moves]
    .filter(
      ([run, happening]) =>
        !mayFault.has(run) && returnedForBaseConflict(happening),
    )
    .map(([run]) => run);

// The runs that handed over as done, and whose task the line then moved on from their station for a conflict with the base, with no correction faulting them or awaiting classification. The line overrode what the run handed over, so its station did not accept it as it was, though the task never came back to the station: a review that missed the conflict is otherwise compared with the later run people kept on the rebased branch, which no replay from the run's own base can meet (R11-P1-90).
// GitHub's base-moved flag on the conflict does not narrow this: it says the base moved after the head was pushed, which for a review is before it started, so the review saw the conflict at its own base. Where the conflict truly came later, a replay from the run's base meets none, and leaving the run off the reading costs a sample, not a verdict.
export const movedOnForConflictAfterDoneOf = (
  corrections: readonly CorrectionOfRun[],
  movesAfterDone: ReadonlyMap<string, string | null>,
): ReadonlySet<string> =>
  new Set(movedForConflict(movesAfterDone, mayFaultOf(corrections)));

// The runs sent back only for a conflict with the base: every faulting correction of the run names only that conflict, or no correction faults it or may yet, and the line moved its work back for that conflict, or moved the task on from the run's station for it after the run handed over as done. One finding in the change itself makes the run's fault its own work's.
export const conflictOnlyRunsOf = (
  corrections: readonly CorrectionOfRun[],
  lineReturns: ReadonlyMap<string, string | null> = new Map(),
  movesAfterDone: ReadonlyMap<string, string | null> = new Map(),
): ReadonlySet<string> => {
  const faulting = corrections.filter((each) => each.faultsItsRun);
  const inTheChange = new Set(
    faulting
      .filter((each) => !conflictsOnlyWithBase(each))
      .map((each) => each.runId.value),
  );
  const faulted = new Set(faulting.map((each) => each.runId.value));
  const mayFault = mayFaultOf(corrections);

  return new Set([
    ...[...faulted].filter((each) => !inTheChange.has(each)),
    ...movedForConflict(lineReturns, mayFault),
    ...movedForConflict(movesAfterDone, mayFault),
  ]);
};
