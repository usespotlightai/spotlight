import { catastropheBoundOf } from '@replays/domain/services/catastrophe-bound';
import type { PairedSuccess } from '@replays/domain/services/gain-estimate';
import { pervadesSet } from '@replays/domain/services/pattern-gate';
import { taskSuccessesOf } from '@replays/domain/services/replay-results';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type {
  CandidateProof,
  CatastropheBound,
  ControlSizing,
  PatternGate,
} from '@replays/domain/value-objects/candidate-proof';
import type { ControlDraw } from '@replays/domain/value-objects/held-out-split.vo';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { RegressionLimit } from '@replays/domain/value-objects/regression-limit';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

interface SplitEntry {
  readonly runId: RunId;
  readonly taskId: TaskId;
}

interface CandidateReplay {
  readonly candidateId: CandidateId;
  readonly replay: { readonly replayId: ReplayId };
}

export interface ProvenSearch {
  readonly aim: PatternAim | null;
  readonly seed: { readonly replay: { readonly replayId: ReplayId } };
  readonly proposals: readonly CandidateReplay[];
  readonly heldOut: readonly CandidateReplay[];
  readonly split: {
    readonly searched: readonly SplitEntry[];
    readonly heldOut: readonly SplitEntry[];
  };
}

// The tasks gate (b) bounds a loss on: those outside the pattern's; every task when the search aims at no pattern, or at one on nearly every task of the set (R11-P1-77).
export const controlTasksOf = (
  aim: PatternAim | null,
  entries: readonly { readonly taskId: TaskId }[],
): ((task: TaskId) => boolean) => {
  if (aim === null || pervadesSet(aim, entries)) {
    return () => true;
  }

  return (task) => !aim.isPatternTask(task);
};

// What a split holds out for gate (b): as many control tasks as the sizing needs (R10-31).
export const controlDrawOf = (
  aim: PatternAim | null,
  sizing: ControlSizing,
  entries: readonly { readonly taskId: TaskId }[],
): ControlDraw => ({
  needed: sizing.needed,
  isControl: controlTasksOf(aim, entries),
});

const controlRunsOf = (
  split: ProvenSearch['split'],
  aim: PatternAim | null,
): readonly RunId[] => {
  const isControl = controlTasksOf(aim, [...split.searched, ...split.heldOut]);

  return split.heldOut
    .filter((each) => isControl(each.taskId))
    .map((each) => each.runId);
};

const pairsOn = (
  candidate: ReplayOutcome | null,
  seed: ReplayOutcome | null,
  runs: readonly RunId[],
): readonly PairedSuccess[] => {
  if (!candidate || !seed || runs.length === 0) {
    return [];
  }

  const theirs = taskSuccessesOf(seed, runs);

  return [...taskSuccessesOf(candidate, runs)].flatMap(
    ([original, success]) => {
      const against = theirs.get(original);

      return against === undefined
        ? []
        : [{ candidate: success, baseline: against }];
    },
  );
};

// Gate (b) for a candidate: its held-out replay on the held-out control tasks against the seed (R10-31). The searched tasks are where it was picked, so a loss there reads too well.
export const controlBoundOf = (
  search: ProvenSearch,
  replays: readonly ReplayOutcome[],
  candidateId: CandidateId,
  sizing: ControlSizing,
): CatastropheBound => {
  const found = (id: ReplayId | undefined): ReplayOutcome | null =>
    (id && replays.find((each) => each.id.equals(id))) || null;
  const reached = found(search.seed.replay.replayId);
  const seed =
    reached?.current === 'ceiling-reached' ? reached.withoutUnrun() : reached;
  const heldOut = found(
    search.heldOut.find((each) => each.candidateId.equals(candidateId))?.replay
      .replayId,
  );

  return catastropheBoundOf(
    pairsOn(heldOut, seed, controlRunsOf(search.split, search.aim)),
    sizing,
  );
};

export const proofsOf = (input: {
  readonly search: ProvenSearch;
  readonly replays: readonly ReplayOutcome[];
  readonly sizing: ControlSizing;
  readonly gates: ReadonlyMap<string, PatternGate> | null;
  readonly regressionLimit: RegressionLimit | null;
}): readonly CandidateProof[] =>
  input.search.proposals.map((proposal) => ({
    candidateId: proposal.candidateId,
    pattern: input.gates?.get(proposal.candidateId.value) ?? null,
    control: controlBoundOf(
      input.search,
      input.replays,
      proposal.candidateId,
      input.sizing,
    ),
    regressionLimit: input.regressionLimit,
  }));

export const proofFor = (
  proofs: readonly CandidateProof[] | undefined,
  candidateId: CandidateId,
): CandidateProof | null =>
  proofs?.find((each) => each.candidateId.equals(candidateId)) ?? null;
