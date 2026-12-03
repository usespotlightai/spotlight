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
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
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

// The runs of the set outside the pattern's tasks; every run when the search aims at no pattern.
const controlRunsOf = (
  entries: readonly SplitEntry[],
  aim: PatternAim | null,
): readonly RunId[] =>
  entries
    .filter((each) => aim === null || !aim.isPatternTask(each.taskId))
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

// Gate (b) for a candidate: its searched replay on the searched control tasks and its held-out replay on the held-out ones, each against the seed.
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
  const of = (replays: readonly CandidateReplay[]) =>
    found(
      replays.find((each) => each.candidateId.equals(candidateId))?.replay
        .replayId,
    );

  return catastropheBoundOf(
    [
      ...pairsOn(
        of(search.proposals),
        seed,
        controlRunsOf(search.split.searched, search.aim),
      ),
      ...pairsOn(
        of(search.heldOut),
        seed,
        controlRunsOf(search.split.heldOut, search.aim),
      ),
    ],
    sizing,
  );
};

export const proofsOf = (input: {
  readonly search: ProvenSearch;
  readonly replays: readonly ReplayOutcome[];
  readonly sizing: ControlSizing;
  readonly gates: ReadonlyMap<string, PatternGate> | null;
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
  }));

export const proofFor = (
  proofs: readonly CandidateProof[] | undefined,
  candidateId: CandidateId,
): CandidateProof | null =>
  proofs?.find((each) => each.candidateId.equals(candidateId)) ?? null;
