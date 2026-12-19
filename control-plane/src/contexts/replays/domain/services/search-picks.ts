import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import { leftToAPerson } from '@replays/domain/services/hiding-checks';
import { overfitOf } from '@replays/domain/services/overfit';
import {
  isCheaperAtParity,
  rankedOf,
} from '@replays/domain/services/search-ranking';
import { exceedsRegressionLimit } from '@replays/domain/services/search-regressions';
import type { SearchScores } from '@replays/domain/services/search-scores';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import type { KeptFinding } from '@replays/domain/value-objects/hiding-finding';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import {
  declinedWith,
  type SearchPick,
  type SearchPickDecline,
} from '@replays/domain/value-objects/search-pick';
import { firstOf } from '@shared-kernel/domain/item-at';

type Scored = SearchScores['candidates'][number];

export interface PickConstraints {
  readonly rejected: readonly CandidateId[];
  // What each candidate's hiding checks kept.
  readonly hiding: readonly {
    readonly candidateId: CandidateId;
    readonly findings: readonly KeptFinding[];
  }[];
  readonly pullRequestOpen: boolean;
  readonly stationGone: boolean;
  readonly proofs: readonly CandidateProof[];
}

export const NO_CONSTRAINTS: PickConstraints = {
  rejected: [],
  hiding: [],
  pullRequestOpen: false,
  stationGone: false,
  proofs: [],
};

export const proofOf = (
  constraints: PickConstraints,
  candidateId: CandidateId,
): CandidateProof | null =>
  constraints.proofs.find((each) => each.candidateId.equals(candidateId)) ??
  null;

// Gate (b), for every objective: only a loss shown on enough tasks declines; one too few tasks could tell goes on to a canary or a person (R10-31).
export const controlDeclineOf = (
  proof: CandidateProof | null,
): SearchPickDecline | null =>
  proof?.control.verdict === 'broken' ? 'catastrophic-loss' : null;

// A pick whose control had too few held-out tasks to tell goes on as a canary proposal does: to a canary where one can decide, else to a person (R10-31).
// A search whose pattern only a canary proves goes there anyway: its control is only noted.
export const routedPickOf = (
  pick: SearchPick,
  provesOnCanary: boolean,
): SearchPick =>
  pick.outcome === 'picked' &&
  !pick.forCanary &&
  !provesOnCanary &&
  pick.proofs?.find((each) => each.candidateId.equals(pick.candidateId))
    ?.control.verdict === 'underpowered'
    ? { ...pick, forCanary: true, controlUntold: true }
    : pick;

const declineOf = (
  candidate: Scored,
  seed: Scored,
  objective: SearchObjective,
  threshold: ReplayThreshold | null,
  constraints: PickConstraints,
): SearchPickDecline | null => {
  if (objective === 'success' && candidate.heldOutSignificance !== 'better') {
    return 'no-held-out-gain';
  }
  if (
    objective === 'cost' &&
    !isCheaperAtParity(
      candidate.heldOutSignificance,
      candidate.costPerRun,
      seed.costPerRun,
    )
  ) {
    return 'not-cheaper';
  }

  const control = controlDeclineOf(proofOf(constraints, candidate.candidateId));

  if (control) {
    return control;
  }
  if (exceedsRegressionLimit(candidate.regressions, threshold)) {
    return 'over-regression-limit';
  }
  if (overfitOf(candidate.searchedGain, candidate.heldOutGain) !== null) {
    return 'likely-overfit';
  }
  const findings =
    constraints.hiding.find((each) =>
      each.candidateId.equals(candidate.candidateId),
    )?.findings ?? [];

  if (leftToAPerson(findings, candidate.observability)) {
    return 'needs-a-person';
  }

  return null;
};

const UNMEASURED: readonly SearchPickDecline[] = [
  'no-candidate',
  'no-held-out-gain',
  'not-cheaper',
  'likely-overfit',
  'control-underpowered',
];

// A candidate counts by its held-out comparison once held out, else by its searched one.
export const comparedOn = (candidate: Scored): number =>
  candidate.heldOutReplayId ? candidate.heldOutTasks : candidate.searchedTasks;

// Not doing better says nothing when no candidate was compared on as many tasks as the gate needs.
const declinedFor = (
  scores: SearchScores,
  reason: SearchPickDecline,
  top?: {
    readonly candidateId: CandidateId;
    readonly rejected: readonly CandidateId[];
  },
): SearchPick => {
  const compared = Math.max(0, ...scores.candidates.map(comparedOn));

  if (
    UNMEASURED.includes(reason) &&
    scores.candidates.length > 0 &&
    compared < MIN_PAIRED_TASKS
  ) {
    return { outcome: 'declined', reason: 'inconclusive', compared };
  }

  return top
    ? declinedWith(reason, top.candidateId, top.rejected)
    : { outcome: 'declined', reason };
};

export const autoPickOf = (
  scores: SearchScores,
  objective: SearchObjective,
  threshold: ReplayThreshold | null,
  constraints: PickConstraints,
): SearchPick => {
  if (constraints.stationGone) {
    return { outcome: 'declined', reason: 'station-gone' };
  }

  const heldOut = scores.candidates.filter(
    (each) => each.heldOutScore !== null,
  );
  const ranked = rankedOf([scores.seed, ...heldOut], objective).filter(
    (each) => !each.seed,
  );
  const top = firstOf(ranked) ?? firstOf(heldOut);

  if (top === undefined) {
    return declinedFor(scores, 'no-candidate');
  }

  const passing = ranked.filter(
    (each) =>
      declineOf(each, scores.seed, objective, threshold, constraints) === null,
  );
  const fresh = passing.find(
    (each) =>
      !constraints.rejected.some((rejected) =>
        rejected.equals(each.candidateId),
      ),
  );

  if (fresh && constraints.pullRequestOpen) {
    // A candidate passed every check: Spotlight picks again once the open config pull request merges or closes (R11-P1-104).
    return { outcome: 'declined', reason: 'pull-request-open' };
  }
  if (fresh) {
    return { outcome: 'picked', candidateId: fresh.candidateId };
  }

  return passing.length > 0
    ? { outcome: 'declined', reason: 'rejected-before' }
    : declinedFor(
        scores,
        declineOf(top, scores.seed, objective, threshold, constraints) ??
          'no-candidate',
        { candidateId: top.candidateId, rejected: constraints.rejected },
      );
};
