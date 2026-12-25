import { leftToAPerson } from '@replays/domain/services/hiding-checks';
import { gateDecides } from '@replays/domain/services/pattern-gate';
import {
  dropsPattern,
  type PatternDrop,
  screenDecides,
} from '@replays/domain/services/pattern-recurrence';
import {
  controlDeclineOf,
  type PickConstraints,
  proofOf,
} from '@replays/domain/services/search-picks';
import { exceedsRegressionLimit } from '@replays/domain/services/search-regressions';
import type { SearchScores } from '@replays/domain/services/search-scores';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import {
  declinedWith,
  type SearchPick,
  type SearchPickDecline,
} from '@replays/domain/value-objects/search-pick';
import { firstOf } from '@shared-kernel/domain/item-at';

type Scored = SearchScores['candidates'][number];

// The share of the seed's recurring tasks a candidate no longer shows it on, so a candidate compared on more tasks does not rank higher for that alone.
const fewer = (drop: PatternDrop | undefined): number =>
  drop && drop.seedRecurs > 0
    ? (drop.seedRecurs - drop.candidateRecurs) / drop.seedRecurs
    : Number.NEGATIVE_INFINITY;

const successOf = (candidate: Scored): number =>
  candidate.heldOutScore ?? candidate.searchScore ?? 0;

const pValueOf = (proof: CandidateProof | null): number =>
  proof?.pattern?.pValue ?? 1;

// The seed recurred on a screened task and the candidate on as many: a real negative, however few the tasks.
const showsAsOften = (drop: PatternDrop): boolean =>
  drop.seedRecurs > 0 && drop.candidateRecurs >= drop.seedRecurs;

// Gate (a) decides: a candidate its tasks could not decide is inconclusive, never refuted. Without a held-out replay, a screen refutes it on enough tasks, or on any where it showed the pattern as often as the seed.
const patternDeclineOf = (
  candidate: Scored,
  screen: PatternDrop | undefined,
  constraints: PickConstraints,
): SearchPickDecline | null => {
  const gate = proofOf(constraints, candidate.candidateId)?.pattern ?? null;

  if (gate?.passes) {
    return null;
  }
  if (candidate.heldOutReplayId === null && !(screen && dropsPattern(screen))) {
    return screen && (screenDecides(screen) || showsAsOften(screen))
      ? 'pattern-not-dropped'
      : 'inconclusive';
  }

  return gate && gateDecides(gate) ? 'pattern-not-proven' : 'inconclusive';
};

// The tasks an inconclusive candidate was compared on: those its screen paired when too few to decide, else those its gate paired.
const comparedOf = (
  candidate: Scored,
  screen: PatternDrop | undefined,
  constraints: PickConstraints,
): number => {
  const gate = proofOf(constraints, candidate.candidateId)?.pattern;

  if (candidate.heldOutReplayId === null && screen && !screenDecides(screen)) {
    return screen.tasks;
  }

  return gate ? gate.wins + gate.losses : 0;
};

// Gate (b) and the other guards, which hold whatever gate (a) said.
const otherDeclineOf = (
  candidate: Scored,
  threshold: ReplayThreshold | null,
  constraints: PickConstraints,
): SearchPickDecline | null => {
  const proof = proofOf(constraints, candidate.candidateId);

  // The bootstrap stays a guard: gate (b) may leave out the pattern's own tasks.
  if (
    (candidate.heldOutSignificance ?? candidate.searchedSignificance) ===
    'worse'
  ) {
    return 'success-regressed';
  }

  const control = controlDeclineOf(proof);

  if (control) {
    return control;
  }
  if (exceedsRegressionLimit(candidate.regressions, threshold)) {
    return 'over-regression-limit';
  }

  // A candidate that may hide the failure cuts the signal without fixing it.
  const findings =
    constraints.hiding.find((each) =>
      each.candidateId.equals(candidate.candidateId),
    )?.findings ?? [];

  return leftToAPerson(findings, candidate.observability)
    ? 'needs-a-person'
    : null;
};

// Gate (a) on the gate tasks decides; gate (b) guards station success on the control tasks.
const declineOf = (
  candidate: Scored,
  screen: PatternDrop | undefined,
  threshold: ReplayThreshold | null,
  constraints: PickConstraints,
): SearchPickDecline | null =>
  patternDeclineOf(candidate, screen, constraints) ??
  otherDeclineOf(candidate, threshold, constraints);

const rankedBy = (
  candidates: readonly Scored[],
  screens: ReadonlyMap<string, PatternDrop>,
  proofs: readonly CandidateProof[] = [],
): Scored[] => {
  const screenOf = (candidate: Scored) =>
    screens.get(candidate.candidateId.value);
  const pOf = (candidate: Scored) =>
    pValueOf(
      proofs.find((each) => each.candidateId.equals(candidate.candidateId)) ??
        null,
    );

  return [...candidates].sort(
    (one, other) =>
      pOf(one) - pOf(other) ||
      fewer(screenOf(other)) - fewer(screenOf(one)) ||
      successOf(other) - successOf(one) ||
      (one.comparableCost ?? Number.POSITIVE_INFINITY) -
        (other.comparableCost ?? Number.POSITIVE_INFINITY) ||
      one.candidateId.value.localeCompare(other.candidateId.value),
  );
};

// The candidates to hold out: those whose searched replays cut the pattern, the most first.
export const patternHeldOutOf = (
  scores: SearchScores,
  drops: ReadonlyMap<string, PatternDrop>,
  finished: (candidateId: Scored['candidateId']) => boolean,
): readonly Scored[] =>
  rankedBy(
    scores.candidates.filter((each) => {
      const drop = drops.get(each.candidateId.value);

      return (
        finished(each.candidateId) && drop !== undefined && dropsPattern(drop)
      );
    }),
    drops,
  );

// The cheaper of two candidates that both pass, for a search down the cost ladder.
const byCost = (one: Scored, other: Scored): number =>
  (one.comparableCost ?? Number.POSITIVE_INFINITY) -
  (other.comparableCost ?? Number.POSITIVE_INFINITY);

// screens: how far each candidate's searched replay cut the pattern. cheapest: a search down the cost ladder picks the cheapest candidate that passes (R11-P2-75).
export const patternPickOf = (
  scores: SearchScores,
  screens: ReadonlyMap<string, PatternDrop>,
  threshold: ReplayThreshold | null,
  constraints: PickConstraints,
  cheapest = false,
): SearchPick => {
  if (constraints.stationGone) {
    return { outcome: 'declined', reason: 'station-gone' };
  }

  const ranked = rankedBy(
    scores.candidates.filter((each) => each.finished),
    screens,
    constraints.proofs,
  );
  const top = firstOf(ranked);

  if (top === undefined) {
    return { outcome: 'declined', reason: 'no-candidate' };
  }
  // No candidate replayed a pattern task the seed replayed too: nothing was compared.
  if (
    ranked.every(
      (each) => (screens.get(each.candidateId.value)?.tasks ?? 0) === 0,
    ) &&
    ranked.every((each) => {
      const gate = proofOf(constraints, each.candidateId)?.pattern;

      return !gate || gate.wins + gate.losses + gate.ties === 0;
    })
  ) {
    return { outcome: 'declined', reason: 'inconclusive', compared: 0 };
  }

  const declineFor = (candidate: Scored) =>
    declineOf(
      candidate,
      screens.get(candidate.candidateId.value),
      threshold,
      constraints,
    );
  const passed = ranked.filter((each) => declineFor(each) === null);
  const passing = cheapest ? [...passed].sort(byCost) : passed;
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

  const reason =
    passing.length > 0
      ? 'rejected-before'
      : (declineFor(top) ?? 'no-candidate');
  return reason === 'inconclusive'
    ? {
        outcome: 'declined',
        reason,
        compared: comparedOf(
          top,
          screens.get(top.candidateId.value),
          constraints,
        ),
      }
    : declinedWith(reason, top.candidateId, constraints.rejected);
};

/**
 * The candidates to keep when gate (a) could not be decided: those that passed
 * the screen and every other gate, best first. They wait for new tasks to
 * gate them on, or go to a canary.
 */
export const keptForGateOf = (
  scores: SearchScores,
  screens: ReadonlyMap<string, PatternDrop>,
  threshold: ReplayThreshold | null,
  constraints: PickConstraints,
): readonly Scored['candidateId'][] =>
  rankedBy(
    scores.candidates.filter((each) => each.finished),
    screens,
    constraints.proofs,
  )
    .filter((each) => {
      const screen = screens.get(each.candidateId.value);

      return (
        screen !== undefined &&
        dropsPattern(screen) &&
        patternDeclineOf(each, screen, constraints) === 'inconclusive' &&
        otherDeclineOf(each, threshold, constraints) === null
      );
    })
    .map((each) => each.candidateId);

/**
 * What becomes of the best candidate kept when gate (a) could not be decided.
 * It waits for new tasks to gate it on, in every round of the pick, also one
 * made again after another config pull request, as the line's policy says.
 * Else, for a pattern too rare to wait for, it goes to a canary; while another
 * config pull request is open at the station, it waits for that one first
 * (R11-P1-104). Without a kept candidate, the pick stands as it is.
 */
export const keptRouteOf = (
  best: Scored['candidateId'] | null,
  waitsForNewTasks: boolean,
  pullRequestOpen: boolean,
): { readonly kind: 'reopen-gate' } | SearchPick | null => {
  if (best === null) {
    return null;
  }
  if (waitsForNewTasks) {
    return { kind: 'reopen-gate' };
  }

  return pullRequestOpen
    ? { outcome: 'declined', reason: 'pull-request-open' }
    : { outcome: 'picked', candidateId: best, forCanary: true };
};

const canaryDeclineOf = (
  candidate: Scored,
  threshold: ReplayThreshold | null,
  constraints: PickConstraints,
): SearchPickDecline | null => {
  if (
    (candidate.heldOutSignificance ?? candidate.searchedSignificance) ===
    'worse'
  ) {
    return 'success-regressed';
  }

  const control = controlDeclineOf(proofOf(constraints, candidate.candidateId));

  if (control) {
    return control;
  }
  if (exceedsRegressionLimit(candidate.regressions, threshold)) {
    return 'over-regression-limit';
  }

  const findings =
    constraints.hiding.find((each) =>
      each.candidateId.equals(candidate.candidateId),
    )?.findings ?? [];

  return leftToAPerson(findings, candidate.observability)
    ? 'needs-a-person'
    : null;
};

// Proposing for a canary, which proves the fix on live tasks: the candidate that succeeded most, unless it may hide the failure or lose badly on the control tasks. A bound too few tasks could power is only noted.
export const canaryPickOf = (
  scores: SearchScores,
  threshold: ReplayThreshold | null,
  constraints: PickConstraints,
): SearchPick => {
  if (constraints.stationGone) {
    return { outcome: 'declined', reason: 'station-gone' };
  }

  const ranked = [...scores.candidates]
    .filter((each) => each.finished)
    .sort(
      (one, other) =>
        successOf(other) - successOf(one) ||
        one.candidateId.value.localeCompare(other.candidateId.value),
    );
  const top = firstOf(ranked);

  if (top === undefined) {
    return { outcome: 'declined', reason: 'no-candidate' };
  }

  const passing = ranked.filter(
    (each) => canaryDeclineOf(each, threshold, constraints) === null,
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

  return declinedWith(
    passing.length > 0
      ? 'rejected-before'
      : (canaryDeclineOf(top, threshold, constraints) ?? 'no-candidate'),
    top.candidateId,
    constraints.rejected,
  );
};
