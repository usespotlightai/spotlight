import type { RateInterval } from '@replays/domain/services/bootstrap';
import {
  type CostComparison,
  costsBetween,
} from '@replays/domain/services/cost-comparison';
import {
  type GainEstimate,
  type GainSignificance,
  gainBetween,
  pairedTasksBetween,
} from '@replays/domain/services/gain-estimate';
import {
  type ObservabilityCheck,
  observabilityOf,
} from '@replays/domain/services/observability-guard';
import {
  type PairTally,
  pairTallyOf,
  type RunUsageMeans,
  totalsOf,
} from '@replays/domain/services/replay-results';
import {
  countRegressions,
  NO_REGRESSIONS,
  regressionsOf,
  type SearchRegressions,
} from '@replays/domain/services/search-regressions';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type {
  EntryOutcome,
  ReplayOutcome,
} from '@replays/domain/value-objects/replay-outcome.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import type { StationChange } from '@replays/domain/value-objects/station-changes.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

interface CandidateScores {
  readonly candidateId: CandidateId;
  readonly searchedGain: GainEstimate | null;
  readonly heldOutGain: GainEstimate | null;
  readonly searchedPairs: PairTally | null;
  // The tasks it and the live config both scored, searched and held out.
  readonly searchedTasks: number;
  readonly heldOutTasks: number;
  readonly heldOutPairs: PairTally | null;
  readonly searchedSignificance: GainSignificance | null;
  readonly heldOutSignificance: GainSignificance | null;
  readonly regressions: SearchRegressions;
  readonly observability: ObservabilityCheck | null;
  readonly replayId: ReplayId;
  readonly heldOutReplayId: ReplayId | null;
  readonly seed: boolean;
  readonly finished: boolean;
  readonly searchScore: number | null;
  readonly searchInterval: RateInterval | null;
  readonly searchScored: number;
  readonly heldOutScore: number | null;
  readonly heldOutInterval: RateInterval | null;
  // Over all its scored searched runs, to show; null while any of them has no price.
  readonly costPerRun: number | null;
  // Its cost and the seed's on the searched tasks that have a price on both sides; null when too few do, and for the seed.
  readonly costAgainstSeed: CostComparison | null;
  // What ranks the configs of one search by cost: only the order means something.
  readonly comparableCost: number | null;
  readonly spent: Money;
}

interface SearchedReplay {
  readonly candidateId: CandidateId;
  readonly replay: { readonly replayId: ReplayId };
}

export interface ScoredSearch {
  readonly objective: SearchObjective;
  readonly aim: {
    readonly countsToolErrors: boolean;
    isLowRisk(changes: readonly StationChange[]): boolean;
  } | null;
  readonly budget: { readonly ceiling: { readonly currency: string } };
  readonly seed: SearchedReplay;
  readonly proposals: readonly SearchedReplay[];
  readonly heldOut: readonly SearchedReplay[];
  readonly split: {
    readonly searchedRuns: readonly RunId[];
    readonly heldOutRuns: readonly RunId[];
  };
}

// What a proposed candidate changes from the seed; null when it is not known, so the candidate gets every check.
export type CandidateChangesOf = (
  candidateId: CandidateId,
) => readonly StationChange[] | null;

const UNKNOWN_CHANGES: CandidateChangesOf = () => null;

export const changesAmong =
  (
    candidates: readonly {
      readonly id: CandidateId;
      readonly changedFrom: { readonly changes: readonly StationChange[] };
    }[],
  ): CandidateChangesOf =>
  (candidateId) =>
    candidates.find((each) => each.id.equals(candidateId))?.changedFrom
      .changes ?? null;

export interface SearchScores {
  readonly seed: CandidateScores;
  readonly candidates: readonly CandidateScores[];
}

interface Scored {
  readonly score: number | null;
  readonly interval: RateInterval | null;
  readonly scored: number;
  readonly costPerRun: number | null;
  readonly spent: Money;
  readonly usage: RunUsageMeans | null;
}

export const scoredOn = (
  replay: ReplayOutcome | null,
  runSubset: readonly RunId[] | null,
  currency: string,
): Scored => {
  if (!replay) {
    return {
      score: null,
      interval: null,
      scored: 0,
      costPerRun: null,
      spent: Money.none(currency),
      usage: null,
    };
  }

  const totals = totalsOf(replay, runSubset);
  const priced =
    totals.unpriced === 0 &&
    totals.unpricedCalls === 0 &&
    totals.spentElsewhere.length === 0;

  return {
    score: totals.successRate,
    interval: totals.interval,
    scored: totals.scored,
    costPerRun:
      priced && totals.scored > 0 ? totals.spent.amount / totals.scored : null,
    spent: totals.spent,
    usage: totals.usage,
  };
};

const entriesOn = (
  replay: ReplayOutcome | null,
  runs: readonly RunId[],
): readonly EntryOutcome[] =>
  replay?.entries.filter((each) =>
    runs.some((run) => run.equals(each.original)),
  ) ?? [];

const finished = (replay: ReplayOutcome | null): boolean =>
  replay?.current === 'finished';

const comparableSeed = (seed: ReplayOutcome | null): boolean =>
  finished(seed) || seed?.current === 'ceiling-reached';

const pairedOn = (
  replay: ReplayOutcome | null,
  seed: ReplayOutcome | null,
  runSubset: readonly RunId[],
): number => (replay && seed ? pairedTasksBetween(replay, seed, runSubset) : 0);

const pairsOf = (
  replay: ReplayOutcome | null,
  runSubset: readonly RunId[],
): PairTally | null => (replay ? pairTallyOf(replay, runSubset) : null);

const removesOnlyUnused = (
  search: ScoredSearch,
  changes: readonly StationChange[] | null,
): boolean =>
  changes !== null && search.aim !== null && search.aim.isLowRisk(changes);

/**
 * How a search's configs rank by cost. Each candidate may lack a price on other
 * tasks, so they rank by how much more they cost than the seed on the same
 * tasks. When none compares with the seed, they rank by their own cost per run.
 */
const withComparableCosts = (scores: {
  readonly seed: Omit<CandidateScores, 'comparableCost'>;
  readonly candidates: readonly Omit<CandidateScores, 'comparableCost'>[];
}): SearchScores => {
  const againstSeed = scores.candidates.some(
    (each) => each.costAgainstSeed !== null,
  );

  return {
    seed: {
      ...scores.seed,
      comparableCost: againstSeed ? 0 : scores.seed.costPerRun,
    },
    candidates: scores.candidates.map((each) => ({
      ...each,
      comparableCost: againstSeed
        ? each.costAgainstSeed &&
          each.costAgainstSeed.candidate - each.costAgainstSeed.baseline
        : each.costPerRun,
    })),
  };
};

// What a run of a candidate and of the live config cost, to show side by side: on the same tasks where they compare.
export const costsPerRunOf = (
  scores: SearchScores,
  candidateId: CandidateId,
): { readonly candidate: number | null; readonly live: number | null } => {
  const scored = scores.candidates.find((each) =>
    each.candidateId.equals(candidateId),
  );

  return {
    candidate: scored?.costAgainstSeed?.candidate ?? scored?.costPerRun ?? null,
    live: scored?.costAgainstSeed?.baseline ?? scores.seed.costPerRun,
  };
};

export const scoresOf = (
  search: ScoredSearch,
  replays: readonly ReplayOutcome[],
  minGain: number,
  changesOf: CandidateChangesOf = UNKNOWN_CHANGES,
): SearchScores => {
  const currency = search.budget.ceiling.currency;
  const gains = searchGainsOf(search, replays, minGain);
  const found = (id: ReplayId): ReplayOutcome | null =>
    replays.find((each) => each.id.equals(id)) ?? null;
  const reached = found(search.seed.replay.replayId);
  const seedReplay =
    reached?.current === 'ceiling-reached' ? reached.withoutUnrun() : reached;
  const seedSearched = scoredOn(
    seedReplay,
    search.split.searchedRuns,
    currency,
  );
  const seedHeldOut = scoredOn(seedReplay, search.split.heldOutRuns, currency);

  return withComparableCosts({
    seed: {
      candidateId: search.seed.candidateId,
      searchedGain: null,
      heldOutGain: null,
      searchedPairs: null,
      heldOutPairs: null,
      searchedTasks: 0,
      heldOutTasks: 0,
      searchedSignificance: null,
      heldOutSignificance: null,
      regressions: NO_REGRESSIONS,
      observability: null,
      replayId: search.seed.replay.replayId,
      heldOutReplayId: null,
      seed: true,
      finished: finished(seedReplay),
      searchScore: seedSearched.score,
      searchInterval: seedSearched.interval,
      searchScored: seedSearched.scored,
      heldOutScore: comparableSeed(seedReplay) ? seedHeldOut.score : null,
      heldOutInterval: comparableSeed(seedReplay) ? seedHeldOut.interval : null,
      costPerRun: seedSearched.costPerRun,
      costAgainstSeed: null,
      spent: seedReplay?.spent ?? Money.none(currency),
    },
    candidates: search.proposals.map((proposal) => {
      const searchReplay = found(proposal.replay.replayId);
      const heldOutId =
        search.heldOut.find((each) =>
          each.candidateId.equals(proposal.candidateId),
        )?.replay.replayId ?? null;
      const heldOutReplay = heldOutId ? found(heldOutId) : null;
      const searched = scoredOn(
        searchReplay,
        search.split.searchedRuns,
        currency,
      );
      const heldOut = scoredOn(
        heldOutReplay,
        search.split.heldOutRuns,
        currency,
      );

      const gain = gains.get(proposal.candidateId.value);

      return {
        candidateId: proposal.candidateId,
        searchedGain: gain?.searched ?? null,
        heldOutGain: gain?.heldOut ?? null,
        searchedPairs: pairsOf(searchReplay, search.split.searchedRuns),
        searchedTasks: pairedOn(
          searchReplay,
          seedReplay,
          search.split.searchedRuns,
        ),
        heldOutTasks: pairedOn(
          heldOutReplay,
          seedReplay,
          search.split.heldOutRuns,
        ),
        heldOutPairs: pairsOf(heldOutReplay, search.split.heldOutRuns),
        searchedSignificance: gain?.searched?.significance ?? null,
        heldOutSignificance: gain?.heldOut?.significance ?? null,
        regressions: gain?.regressions ?? NO_REGRESSIONS,
        observability: observabilityOf({
          candidate: [
            ...entriesOn(searchReplay, search.split.searchedRuns),
            ...entriesOn(heldOutReplay, search.split.heldOutRuns),
          ],
          seed: entriesOn(seedReplay, [
            ...search.split.searchedRuns,
            ...search.split.heldOutRuns,
          ]),
          objective: search.objective,
          signalCountsToolErrors: search.aim?.countsToolErrors === true,
          removesOnlyUnused: removesOnlyUnused(
            search,
            changesOf(proposal.candidateId),
          ),
        }),
        replayId: proposal.replay.replayId,
        heldOutReplayId: heldOutId,
        seed: false,
        finished: finished(searchReplay),
        searchScore: searched.score,
        searchInterval: searched.interval,
        searchScored: searched.scored,
        heldOutScore: finished(heldOutReplay) ? heldOut.score : null,
        heldOutInterval: finished(heldOutReplay) ? heldOut.interval : null,
        costPerRun: searched.costPerRun,
        costAgainstSeed:
          searchReplay && seedReplay
            ? costsBetween(searchReplay, seedReplay, search.split.searchedRuns)
            : null,
        spent: searched.spent.plus(heldOut.spent),
      };
    }),
  });
};

interface SearchGains {
  readonly searched: GainEstimate | null;
  readonly heldOut: GainEstimate | null;
  readonly regressions: SearchRegressions;
}

interface SeedComparison {
  readonly gain: GainEstimate | null;
  readonly regressions: number | null;
}

interface SeedComparisonOptions {
  readonly gain: boolean;
  readonly regressions: boolean;
}

const compareWithSeed = (
  candidate: ReplayOutcome | null,
  seed: ReplayOutcome | null,
  options: SeedComparisonOptions,
  runSubset: readonly RunId[],
  minGain: number,
): SeedComparison =>
  candidate && seed
    ? {
        gain: options.gain
          ? gainBetween(candidate, seed, minGain, runSubset)
          : null,
        regressions: options.regressions
          ? countRegressions(candidate, seed, runSubset)
          : null,
      }
    : { gain: null, regressions: null };

const searchGainsOf = (
  search: ScoredSearch,
  replays: readonly ReplayOutcome[],
  minGain: number,
): ReadonlyMap<string, SearchGains> => {
  const found = (id: ReplayId | null | undefined): ReplayOutcome | null =>
    (id && replays.find((each) => each.id.equals(id))) || null;
  const reached = found(search.seed.replay.replayId);
  const seed =
    reached?.current === 'ceiling-reached' ? reached.withoutUnrun() : reached;

  return new Map(
    search.proposals.map((proposal) => {
      const searchReplay = found(proposal.replay.replayId);
      const heldOutReplay = found(
        search.heldOut.find((each) =>
          each.candidateId.equals(proposal.candidateId),
        )?.replay.replayId,
      );
      const heldOutComparable = finished(heldOutReplay) && comparableSeed(seed);
      const searched = compareWithSeed(
        searchReplay,
        seed,
        {
          gain: finished(searchReplay),
          regressions: finished(searchReplay) && comparableSeed(seed),
        },
        search.split.searchedRuns,
        minGain,
      );
      const heldOut = compareWithSeed(
        heldOutReplay,
        seed,
        { gain: heldOutComparable, regressions: heldOutComparable },
        search.split.heldOutRuns,
        minGain,
      );

      return [
        proposal.candidateId.value,
        {
          searched: searched.gain,
          heldOut: heldOut.gain,
          regressions: regressionsOf(searched.regressions, heldOut.regressions),
        },
      ];
    }),
  );
};

export const heldOutPendingFor = (
  scores: SearchScores,
  candidateId: CandidateId,
  replays: readonly ReplayOutcome[],
): boolean => {
  const picked = scores.candidates.find((each) =>
    each.candidateId.equals(candidateId),
  );
  const unended = (id: ReplayId | null): boolean =>
    id !== null && !replays.find((each) => each.id.equals(id))?.endedAt;

  return (
    !picked?.heldOutGain &&
    picked !== undefined &&
    picked.heldOutReplayId !== null &&
    [picked.heldOutReplayId, scores.seed.heldOutReplayId].some(unended)
  );
};
