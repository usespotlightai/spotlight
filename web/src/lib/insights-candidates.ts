import { createContext } from 'react';

import type {
  ReplayedCandidateResponseDto,
  ReplayedCandidatesResponseDto,
  ReplayedSetResponseDto,
  ReplayedStationResponseDto,
} from '@/lib/api';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';
import { formatCount, runsCounted } from '@/lib/insights';
import { type NestedHeading, SPREAD } from '@/lib/nested-table';
import { nonEmpty } from '@/lib/non-empty';
import { formatPercent } from '@/lib/percent';
import { formatHeldOutRuns } from '@/lib/replay-words';
import type { TooltipNote } from '@/lib/tooltip-note';

export type InsightsCandidates = ReplayedCandidatesResponseDto;
export type CandidatesStation = ReplayedStationResponseDto;
export type CandidatesSet = ReplayedSetResponseDto;
export type SetCandidate = ReplayedCandidateResponseDto;

export const formatCostPerRun = (
  cost: number | null,
  currency: string,
): string =>
  cost === null
    ? t('insights.insightsCandidates.unpriced')
    : spentIn(cost, currency);

export const LIVE_REPLAYED = t(
  'insights.insightsCandidates.liveConfigReplayed',
);

const liveOverSearch = (startedAt: string, searches: number): string =>
  searches === 1
    ? t('insights.insightsCandidates.liveConfigOnTheSearchsTasks')
    : t('insights.insightsCandidates.liveConfigOnTheTasksOfTheSearch', {
        startedAt: formatDay(startedAt.slice(0, 10)),
      });

export type ReplayedMark = 'baseline' | 'searched';

const SOURCES: Record<ReplayedMark, string> = {
  baseline: t('insights.insightsCandidates.live'),
  searched: t('insights.insightsCandidates.search'),
};

export const formatSource = (mark: ReplayedMark): string => SOURCES[mark];

export type ReplayedPoint = {
  readonly key: string;
  readonly label: string;
  readonly searchId: string | null;
  readonly mark: ReplayedMark;
  readonly cost: number;
  readonly value: number;
  readonly scored: number;
  readonly frontier: boolean;
  readonly heldOut: string | null;
};

const formatHeldOutScore = (candidate: SetCandidate): string | null => {
  const heldOut = candidate.heldOut;

  return heldOut === null || heldOut.score === null
    ? null
    : `${formatPercent(heldOut.score)} ${formatHeldOutRuns(heldOut.runs)}`;
};

type Charted = {
  readonly key: string;
  readonly label: string;
  readonly searchId: string | null;
  readonly mark: ReplayedMark;
  readonly success: number | null;
  readonly cost: number | null;
  readonly scored: number;
  readonly frontier: boolean;
  readonly heldOut: string | null;
  readonly chartStatus: SetCandidate['chartStatus'];
};

const searchesOf = (
  set: CandidatesSet,
): NonNullable<SetCandidate['search']>[] => [
  ...new Map(
    set.candidates.flatMap((each) =>
      each.search ? [[each.search.searchId, each.search] as const] : [],
    ),
  ).values(),
];

const seedsOf = (set: CandidatesSet): Charted[] => {
  const searches = searchesOf(set);

  return searches.map((search) => ({
    key: `${set.setId}:seed:${search.searchId}`,
    label: liveOverSearch(search.startedAt, searches.length),
    searchId: search.searchId,
    mark: 'baseline' as const,
    success: search.seed.successRate,
    cost: search.seed.costPerRun,
    scored: search.seed.scored,
    frontier: true,
    heldOut: null,
    chartStatus: search.seed.chartStatus,
  }));
};

const chartedOf = (set: CandidatesSet): Charted[] => [
  ...seedsOf(set),
  ...set.candidates.map((candidate) => ({
    key: `${set.setId}:${candidate.candidateId}`,
    label: candidate.name,
    searchId: candidate.search?.searchId ?? null,
    mark: 'searched' as const,
    success: candidate.successRate,
    cost: candidate.costPerRun,
    scored: candidate.scored,
    frontier: candidate.onFrontier === true,
    heldOut: formatHeldOutScore(candidate),
    chartStatus: candidate.chartStatus,
  })),
];

export const replayedPoints = (set: CandidatesSet): ReplayedPoint[] =>
  chartedOf(set).flatMap((each) =>
    each.chartStatus === 'priced' && each.cost !== null && each.success !== null
      ? [
          {
            key: each.key,
            label: each.label,
            searchId: each.searchId,
            mark: each.mark,
            cost: each.cost,
            value: each.success,
            scored: each.scored,
            frontier: each.frontier,
            heldOut: each.heldOut,
          },
        ]
      : [],
  );

export const replayedFrontiersOf = (
  points: readonly ReplayedPoint[],
): ReplayedPoint[][] => {
  const bySearch = new Map<string, ReplayedPoint[]>();

  for (const point of points) {
    if (point.frontier && nonEmpty(point.searchId)) {
      bySearch.set(point.searchId, [
        ...(bySearch.get(point.searchId) ?? []),
        point,
      ]);
    }
  }

  return [...bySearch.values()].map((each) =>
    [...each].sort((one, other) => one.cost - other.cost),
  );
};

export const stationReplayedPoints = (
  candidates: InsightsCandidates,
  stationId: string,
  currency: string | null,
): ReplayedPoint[] | null => {
  const sets = candidates.stations
    .filter((each) => each.stationId === stationId)
    .flatMap((station) => station.sets);

  return sets.length === 0
    ? null
    : sets
        .filter((set) => currency !== null && set.chartCurrency === currency)
        .flatMap(replayedPoints);
};

export const changeLinkOf = (candidate: SetCandidate): string | null =>
  candidate.pullRequest?.url ?? null;

export const replayedTasksOf = (tasks: number, runs: number): string => {
  if (tasks === 0) {
    return t('insights.insightsCandidates.noTasksReplayedYet');
  }

  return runs === tasks
    ? t('insights.insightsCandidates.tasksReplayed', {
        count: tasks,
        tasks: formatCount(tasks),
      })
    : t('insights.insightsCandidates.tasksReplayedInRuns', {
        count: tasks,
        tasks: formatCount(tasks),
        runs: runsCounted(runs),
      });
};

export const replayedNote = (points: readonly ReplayedPoint[]): string => {
  const scored = Math.max(0, ...points.map((each) => each.scored));

  return t('insights.insightsCandidates.replayedPointsShowReplaySuccess', {
    count: scored,
    runs: formatCount(scored),
  });
};

export const CANDIDATES_TRUNCATED = t(
  'insights.insightsCandidates.onlyTheLatestReplaysIn',
);

export const heldOutBrief = (candidate: SetCandidate): string => {
  const heldOut = candidate.heldOut;

  if (!heldOut) {
    return '–';
  }
  if (heldOut.score !== null) {
    return formatPercent(heldOut.score);
  }

  return heldOut.state === 'queued' || heldOut.state === 'running'
    ? t('insights.insightsCandidates.replaying')
    : '–';
};

export const costBasisNote = ({ shown }: SetCandidate): string | null =>
  shown.costBasis === shown.basis
    ? null
    : t('insights.insightsCandidates.costIsOverAllIts');

const SOURCES_NOTE: TooltipNote = {
  title: t('insights.insightsCandidates.source'),
  rows: [
    [
      t('insights.insightsCandidates.search'),
      t('insights.insightsCandidates.aSearchAgentProposedIt'),
    ],
    [
      t('insights.insightsCandidates.live'),
      t('insights.insightsCandidates.theStationsCurrentConfigReplayed'),
    ],
  ],
};

export const BEST_VALUE = t('insights.insightsCandidates.bestForTheCost');

const CONFIG_NOTE: TooltipNote = {
  title: BEST_VALUE,
  body: t('insights.insightsCandidates.theIndigoDotMarksA'),
};

const GAIN_STEP = 0.1;

export const MIN_GAIN_EXTENT = 0.2;

export const gainExtentOf = (
  stations: readonly CandidatesStation[],
): number => {
  const reach = stations.flatMap((station) =>
    station.sets.flatMap((set) =>
      set.candidates.flatMap((each) =>
        each.gainOverLive
          ? [Math.abs(each.gainOverLive.low), Math.abs(each.gainOverLive.high)]
          : [],
      ),
    ),
  );

  return Math.max(
    MIN_GAIN_EXTENT,
    Math.ceil(Math.max(0, ...reach) / GAIN_STEP - 1e-9) * GAIN_STEP,
  );
};

const gainNote = (extent: number): string => {
  const points = Math.round(extent * 100);

  return t('insights.insightsCandidates.successPointsOverTheLive', { points });
};

export const candidateHeadings = (
  heldOut: boolean,
  extent: number,
): readonly NestedHeading[] => [
  {
    label: t('insights.insightsCandidates.config'),
    indent: 'inner',
    tooltip: CONFIG_NOTE,
  },
  {
    label: t('insights.insightsCandidates.whatChanged'),
    size: 'minmax(7rem,1fr)',
  },
  { label: t('insights.insightsCandidates.source'), tooltip: SOURCES_NOTE },
  { label: t('insights.insightsCandidates.candidate'), numeric: true },
  { label: t('insights.insightsCandidates.live'), numeric: true },
  {
    label: t('insights.insightsCandidates.gainOverLive'),
    size: 'minmax(8rem,1fr)',
    tooltip: gainNote(extent),
  },
  { label: t('insights.insightsCandidates.costPerRun'), numeric: true },
  { label: t('insights.insightsCandidates.liveCost'), numeric: true },
  ...(heldOut
    ? [{ label: t('insights.insightsCandidates.heldOut'), numeric: true }]
    : []),
  { label: t('insights.insightsCandidates.runs'), numeric: true },
];

export const REPLAYED_HEADINGS: readonly NestedHeading[] = [
  {
    label: t('insights.insightsCandidates.config'),
    indent: 'outer',
    size: 'minmax(12rem,2fr)',
  },
  {
    label: t('insights.insightsCandidates.source'),
    tooltip: SOURCES_NOTE,
    size: SPREAD,
  },
  {
    label: t('insights.insightsCandidates.runsScored'),
    numeric: true,
    size: SPREAD,
  },
  {
    label: t('insights.insightsCandidates.costPerRun'),
    numeric: true,
    size: SPREAD,
  },
  {
    label: t('insights.insightsCandidates.replaySuccess'),
    numeric: true,
    size: SPREAD,
  },
  {
    label: t('insights.insightsCandidates.heldOut'),
    numeric: true,
    size: SPREAD,
  },
];

export const CANDIDATES_NOTE = t(
  'insights.insightsCandidates.eachCandidateConfigReplayedOn',
);

export const GainScale = createContext(0.5);
