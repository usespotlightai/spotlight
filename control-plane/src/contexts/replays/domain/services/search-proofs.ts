import { catastropheBoundOf } from '@replays/domain/services/catastrophe-bound';
import type { PairedSuccess } from '@replays/domain/services/gain-estimate';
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

// A task outside the pattern's; every task when the search aims at no pattern.
const isControlTask = (aim: PatternAim | null, task: TaskId): boolean =>
  aim === null || !aim.isPatternTask(task);

// What a split holds out for gate (b): as many control tasks as the sizing needs (R10-31).
export const controlDrawOf = (
  aim: PatternAim | null,
  sizing: ControlSizing,
): ControlDraw => ({
  needed: sizing.needed,
  isControl: (task) => isControlTask(aim, task),
});

const controlRunsOf = (
  entries: readonly SplitEntry[],
  aim: PatternAim | null,
): readonly RunId[] =>
  entries
    .filter((each) => isControlTask(aim, each.taskId))
    .map((each) => each.runId);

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
    pairsOn(heldOut, seed, controlRunsOf(search.split.heldOut, search.aim)),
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
