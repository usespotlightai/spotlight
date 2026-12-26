import type {
  CandidateChecksDto,
  ReplayedBaselineDto,
  ReplayedCandidateDto,
  ReplayedCandidatesDto,
  ReplayedProofDto,
  ReplayedSearchDto,
  ReplayedSearchVerdictDto,
  ReplayedSeedDto,
  ReplayedSetDto,
  ReplayedStationDto,
  ReplaySetHealthDto,
} from '@replays/application/dto/replayed-candidates.dto';
import type {
  ReplayedCandidateRow,
  ReplayedPullRequestRow,
  ReplayedSearchRow,
  ReplayedSetRow,
} from '@replays/application/ports/replayed-candidates-reader.port';
import type { RunSummary } from '@replays/application/ports/trialable-runs.port';
import { candidatePullRequestView } from '@replays/application/queries/views/config-pull-request-views';
import {
  gainView,
  healthView,
  intervalView,
  usageChangeView,
  usageView,
} from '@replays/application/queries/views/replay-views';
import {
  chartCurrencyOf,
  chartStatusOf,
} from '@replays/application/queries/views/replayed-chart';
import { servingBaselineOf } from '@replays/domain/services/baseline';
import { costsBetween } from '@replays/domain/services/cost-comparison';
import { frontierOf } from '@replays/domain/services/frontier';
import {
  gainBetween,
  MIN_PAIRED_TASKS,
} from '@replays/domain/services/gain-estimate';
import { leftToAPerson } from '@replays/domain/services/hiding-checks';
import type { ObservabilityCheck } from '@replays/domain/services/observability-guard';
import {
  taskComparisons,
  usageChangeOf,
} from '@replays/domain/services/replay-results';
import { proofFor } from '@replays/domain/services/search-proofs';
import { scoredOn, scoresOf } from '@replays/domain/services/search-scores';
import type { SetHealth } from '@replays/domain/services/set-health';
import {
  rankedByGain,
  shownOverLive,
} from '@replays/domain/services/shown-over-live';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import type { KeptFinding } from '@replays/domain/value-objects/hiding-finding';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { ReplayedPeriod } from '@replays/domain/value-objects/replayed-period.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface ReplayedCandidatesSeen {
  readonly period: ReplayedPeriod;
  readonly truncated: boolean;
  readonly searches: readonly ReplayedSearchRow[];
  readonly searchReplays: readonly ReplayOutcome[];
  readonly sets: readonly ReplayedSetRow[];
  readonly baselines: readonly ReplayOutcome[];
  readonly candidates: readonly ReplayedCandidateRow[];
  readonly pullRequests: readonly ReplayedPullRequestRow[];
  readonly summaries: readonly RunSummary[];
  readonly standards: ReadonlyMap<string, SetStandard>;
}

export interface SetStandard {
  readonly health: SetHealth;
  readonly minGain: number;
}

type SearchWithoutChartStatus = Omit<ReplayedSearchDto, 'seed'> & {
  readonly seed: Omit<ReplayedSeedDto, 'chartStatus'>;
};

type CandidateWithoutChartStatus = Omit<
  ReplayedCandidateDto,
  'chartStatus' | 'shown' | 'search'
> & {
  readonly search: SearchWithoutChartStatus | null;
};

interface Placed {
  readonly setId: string;
  readonly candidate: CandidateWithoutChartStatus;
}

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;

const verdictView = ({
  pick,
  gateStoppedFor,
}: ReplayedSearchRow): ReplayedSearchVerdictDto | null => {
  // A search whose gate was stopped judged nothing.
  if (!pick || gateStoppedFor !== null) {
    return null;
  }
  if (pick.outcome === 'picked') {
    return { outcome: 'picked', declined: null, compared: null, needed: null };
  }

  return pick.reason === 'inconclusive'
    ? {
        outcome: 'inconclusive',
        declined: null,
        compared: pick.compared ?? 0,
        needed: MIN_PAIRED_TASKS,
      }
    : {
        outcome: 'declined',
        declined: pick.reason,
        compared: null,
        needed: null,
      };
};

const proofView = (proof: CandidateProof | null): ReplayedProofDto | null =>
  proof && {
    pattern: proof.pattern && { ...proof.pattern },
    control: {
      tasks: proof.control.tasks,
      needed: proof.control.needed,
      margin: proof.control.margin,
      discordance: proof.control.discordance,
      loss: proof.control.loss,
      bound: proof.control.bound,
      verdict: proof.control.verdict,
    },
  };

const timeOf = (at: string | null): number =>
  nonEmpty(at) ? new Date(at).getTime() : Number.NEGATIVE_INFINITY;

const newestFirst = (one: string | null, other: string | null): number =>
  timeOf(other) - timeOf(one);

const newestOfTimes = (times: readonly (string | null)[]): string | null =>
  [...times].sort(newestFirst)[0] ?? null;

const newestIn = (set: ReplayedSetDto): string | null =>
  newestOfTimes(set.candidates.map((each) => each.replayedAt));

const newestOf = (station: ReplayedStationDto): string | null => {
  const newest = firstOf(station.sets);

  return newest !== undefined ? newestIn(newest) : null;
};

const extremes = (
  times: readonly Date[],
): { oldest: Date | null; newest: Date | null } => {
  const sorted = [...times].sort(
    (one, other) => one.getTime() - other.getTime(),
  );

  return {
    oldest: sorted[0] ?? null,
    newest: sorted[sorted.length - 1] ?? null,
  };
};

const healthOf = (
  set: ReplayedSetRow,
  summaries: readonly RunSummary[],
  standard: SetStandard,
): ReplaySetHealthDto => {
  const ended = extremes(
    summaries.flatMap((each) =>
      each.endedAt && set.runs.some((run) => run.equals(each.runId))
        ? [each.endedAt]
        : [],
    ),
  );

  return {
    tasks: tasksIn(set.entries.map((each) => each.taskId)),
    runs: set.entries.length,
    oldestRunEndedAt: iso(ended.oldest),
    newestRunEndedAt: iso(ended.newest),
    lastAddedAt: iso(extremes(set.entries.map((each) => each.addedAt)).newest),
    ...healthView(standard.health),
    minGain: standard.minGain,
  };
};

const baselineView = (
  baseline: ReplayOutcome,
  candidates: readonly ReplayedCandidateRow[],
): Omit<ReplayedBaselineDto, 'chartStatus'> => {
  const currency = baseline.currency;
  const scored = scoredOn(baseline, null, currency);

  return {
    replayId: baseline.id.value,
    state: baseline.current,
    fingerprint:
      candidates.find((each) => each.id.equals(baseline.candidateId))
        ?.fingerprint.value ?? null,
    scored: scored.scored,
    successRate: scored.score,
    interval: intervalView(scored.interval),
    costPerRun: scored.costPerRun,
    currency,
    endedAt: iso(baseline.endedAt),
  };
};

const gainOverReference = (
  replay: ReplayOutcome | null,
  baseline: ReplayOutcome | null,
  minGain: number,
): Pick<
  ReplayedCandidateDto,
  | 'live'
  | 'successRateOnCompared'
  | 'intervalOnCompared'
  | 'costPerRunOnCompared'
  | 'usageOnCompared'
  | 'usageChangeOverLive'
  | 'regressions'
  | 'compared'
  | 'gainOverLive'
> => {
  const live =
    replay && baseline && !baseline.id.equals(replay.id) ? baseline : null;
  const compared = (replay && live ? taskComparisons(replay, live) : []).filter(
    (each) => each.baseline.length > 0,
  );
  const shared = compared.map((each) => RunId.of(each.original));
  const theirs = live ? scoredOn(live, shared, live.currency) : null;
  const ours =
    replay && live ? scoredOn(replay, shared, replay.currency) : null;
  // On the same priced tasks where they compare, so one missing price does not hide both.
  const costs = replay && live ? costsBetween(replay, live, shared) : null;

  return {
    live:
      live && theirs
        ? {
            successRate: theirs.score,
            interval: intervalView(theirs.interval),
            costPerRun: costs?.baseline ?? theirs.costPerRun,
            currency: live.currency,
            usage: theirs.usage && usageView(theirs.usage),
          }
        : null,
    successRateOnCompared: ours?.score ?? null,
    intervalOnCompared: intervalView(ours?.interval ?? null),
    costPerRunOnCompared: costs?.candidate ?? ours?.costPerRun ?? null,
    usageOnCompared: ours?.usage ? usageView(ours.usage) : null,
    usageChangeOverLive:
      ours?.usage && theirs?.usage
        ? usageChangeView(usageChangeOf(ours.usage, theirs.usage))
        : null,
    regressions: live ? compared.filter((each) => each.regressed).length : null,
    compared: compared.length,
    gainOverLive: gainView(
      replay && live && gainBetween(replay, live, minGain, shared),
    ),
  };
};

const tasksIn = (tasks: readonly { value: string }[]): number =>
  new Set(tasks.map((each) => each.value)).size;

const changesOf = (candidate: ReplayedCandidateRow | null) =>
  candidate?.changes.map((change) => ({ ...change })) ?? [];

const checksOf = (
  hiding: readonly KeptFinding[],
  observability: ObservabilityCheck | null,
): CandidateChecksDto => ({
  hiding: hiding.map((each) => ({ ...each })),
  observability: observability && {
    ...observability,
    changes: observability.changes.map((each) => ({ ...each })),
  },
  needsAPerson: leftToAPerson(hiding, observability),
});

const searchedOf = (
  search: ReplayedSearchRow,
  searchReplays: readonly ReplayOutcome[],
  candidates: readonly ReplayedCandidateRow[],
  pullRequests: readonly ReplayedPullRequestRow[],
  baseline: ReplayOutcome | null,
  minGain: number,
): readonly CandidateWithoutChartStatus[] => {
  const scores = scoresOf(
    search,
    searchReplays,
    minGain,
    (id) => candidates.find((each) => each.id.equals(id))?.changes ?? null,
  );
  const frontier = frontierOf(
    [scores.seed, ...scores.candidates],
    search.objective,
  );
  const currency = search.budget.ceiling.currency;
  const found = (id: ReplayId | null): ReplayOutcome | null =>
    (id && searchReplays.find((each) => each.id.equals(id))) || null;
  const pullRequestOf = (id: CandidateId) => {
    const opened = pullRequests.find(
      (each) => each.searchId.equals(search.id) && each.candidateId.equals(id),
    );

    return opened ? candidatePullRequestView(opened) : null;
  };

  return search.proposals.flatMap((proposal, at) => {
    const each = itemAt(scores.candidates, at);

    if (each === undefined) {
      return [];
    }

    const candidate =
      candidates.find((one) => one.id.equals(each.candidateId)) ?? null;
    const replay = found(each.replayId);
    const heldOut = found(each.heldOutReplayId);

    return [
      {
        candidateId: each.candidateId.value,
        name: proposal.name.value,
        hypothesis: candidate?.hypothesis?.value ?? null,
        fingerprint: candidate?.fingerprint.value ?? null,
        changes: changesOf(candidate),
        replayId: each.replayId.value,
        replayState: replay?.current ?? null,
        replayStoppedBecause: replay?.stoppedBecause ?? null,
        replayedAt: iso(replay?.startedAt ?? null),
        tasks: search.split.searchedTasks,
        runs: search.split.searched.length,
        successRate: each.searchScore,
        interval: intervalView(each.searchInterval),
        scored: each.searchScored,
        heldOut: each.heldOutReplayId
          ? {
              replayId: each.heldOutReplayId.value,
              state: heldOut?.current ?? null,
              score: each.heldOutScore,
              interval: intervalView(each.heldOutInterval),
              tasks: search.split.heldOutTasks,
              runs: scoredOn(heldOut, search.split.heldOutRuns, currency)
                .scored,
            }
          : null,
        costPerRun: each.costPerRun,
        currency,
        ...gainOverReference(replay, baseline, minGain),
        onFrontier: frontier.some((one) =>
          one.candidateId.equals(each.candidateId),
        ),
        search: {
          searchId: search.id.value,
          state: search.current,
          objective: search.objective,
          startedAt: search.startedAt.toISOString(),
          stopReason: search.stopReason,
          verdict: verdictView(search),
          proof: proofView(proofFor(search.pick?.proofs, each.candidateId)),
          seed: {
            successRate: scores.seed.searchScore,
            interval: intervalView(scores.seed.searchInterval),
            costPerRun: scores.seed.costPerRun,
            scored: scores.seed.searchScored,
          },
        },
        pullRequest: pullRequestOf(each.candidateId),
        checks: checksOf(candidate?.hiding ?? [], each.observability),
      } satisfies CandidateWithoutChartStatus,
    ];
  });
};

const withChartStatus = (
  candidate: CandidateWithoutChartStatus,
  chartCurrency: string | null,
): ReplayedCandidateDto => {
  const { search } = candidate;

  return {
    ...candidate,
    search: search && {
      ...search,
      seed: {
        ...search.seed,
        chartStatus: chartStatusOf(
          {
            finished: true,
            success: search.seed.successRate,
            cost: search.seed.costPerRun,
            currency: candidate.currency,
          },
          chartCurrency,
        ),
      },
    },
    chartStatus: chartStatusOf(
      {
        finished: candidate.replayState === 'finished',
        success: candidate.successRate,
        cost: candidate.costPerRun,
        currency: candidate.currency,
      },
      chartCurrency,
    ),
    shown: shownOverLive({
      overall: {
        successRate: candidate.successRate,
        interval: candidate.interval,
        costPerRun: candidate.costPerRun,
      },
      scored: candidate.scored,
      onCompared: {
        successRate: candidate.successRateOnCompared,
        interval: candidate.intervalOnCompared,
        costPerRun: candidate.costPerRunOnCompared,
      },
      compared: candidate.compared,
      currency: candidate.currency,
      live: candidate.live,
    }),
  };
};

const setWithChartStatus = (
  baseline: Omit<ReplayedBaselineDto, 'chartStatus'> | null,
  placed: readonly CandidateWithoutChartStatus[],
): Pick<ReplayedSetDto, 'baseline' | 'chartCurrency' | 'candidates'> => {
  const newest = [...placed].sort((one, other) =>
    newestFirst(one.replayedAt, other.replayedAt),
  );
  const chartCurrency = chartCurrencyOf(
    baseline?.currency ?? null,
    newest[0]?.currency ?? null,
  );

  return {
    baseline: baseline && {
      ...baseline,
      chartStatus: chartStatusOf(
        {
          finished: baseline.state === 'finished',
          success: baseline.successRate,
          cost: baseline.costPerRun,
          currency: baseline.currency,
        },
        chartCurrency,
      ),
    },
    chartCurrency,
    candidates: rankedByGain(
      newest.map((each) => withChartStatus(each, chartCurrency)),
      (each) => each.gainOverLive?.gain ?? null,
    ),
  };
};

const grouped = <Item>(
  items: readonly Item[],
  keyOf: (item: Item) => string,
): ReadonlyMap<string, readonly Item[]> => {
  const groups = new Map<string, Item[]>();

  for (const each of items) {
    groups.set(keyOf(each), [...(groups.get(keyOf(each)) ?? []), each]);
  }

  return groups;
};

export const replayedCandidatesView = (
  seen: ReplayedCandidatesSeen,
): ReplayedCandidatesDto => {
  const baselines = new Map(
    seen.sets.map((set) => [
      set.id.value,
      servingBaselineOf(
        seen.baselines.filter((each) => each.setId.equals(set.id)),
      ),
    ]),
  );
  const baselineAt = (setId: string) => baselines.get(setId) ?? null;
  const standardOf = (setId: string): SetStandard => {
    const standard = seen.standards.get(setId);

    if (!standard) {
      throw new InconsistentStateError(
        'replayed candidates',
        `read set ${setId} without its live standard`,
      );
    }

    return standard;
  };
  const searched: Placed[] = seen.searches
    .filter(
      (search) =>
        seen.period.includes(search.startedAt) &&
        baselines.has(search.setId.value),
    )
    .flatMap((search) =>
      searchedOf(
        search,
        seen.searchReplays,
        seen.candidates,
        seen.pullRequests,
        baselineAt(search.setId.value),
        standardOf(search.setId.value).minGain,
      ).map((candidate) => ({ setId: search.setId.value, candidate })),
    );
  const bySet = grouped(searched, (each) => each.setId);
  const shown = seen.sets.flatMap((set) => {
    const placed = bySet.get(set.id.value);
    const baseline = baselineAt(set.id.value);

    return placed
      ? [
          {
            station: set.station,
            set: {
              setId: set.id.value,
              stationGone: set.isAtGoneStation,
              health: healthOf(set, seen.summaries, standardOf(set.id.value)),
              ...setWithChartStatus(
                baseline ? baselineView(baseline, seen.candidates) : null,
                placed.map((each) => each.candidate),
              ),
            },
          },
        ]
      : [];
  });
  const stations: ReplayedStationDto[] = [
    ...grouped(
      shown,
      (each) => `${each.station.lineId.value}:${each.station.stationId.value}`,
    ).values(),
  ].flatMap((atStation) => {
    const first = firstOf(atStation);

    return first
      ? [
          {
            lineId: first.station.lineId.value,
            stationId: first.station.stationId.value,
            sets: atStation
              .map((each) => each.set)
              .sort((one, other) =>
                newestFirst(newestIn(one), newestIn(other)),
              ),
          },
        ]
      : [];
  });

  return {
    period: {
      name: seen.period.name,
      from: seen.period.from.toISOString(),
      to: seen.period.to.toISOString(),
    },
    truncated: seen.truncated,
    stations: stations.sort((one, other) =>
      newestFirst(newestOf(one), newestOf(other)),
    ),
  };
};
