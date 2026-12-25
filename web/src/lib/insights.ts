import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';
import type {
  CostFlowLinkResponseDto,
  CostFlowNodeResponseDto,
  CostSliceResponseDto,
  DayOutputResponseDto,
  DayTallyResponseDto,
  DeltaResponseDto,
  FlowResponseDto,
  HarnessResponseDto,
  HeadlineDeltasResponseDto,
  HeadlineResponseDto,
  InsightsCostResponseDto,
  InsightsFlowResponseDto,
  InsightsOverviewResponseDto,
  InsightsPeopleResponseDto,
  InsightsStationsResponseDto,
  InsightsTraceResponseDto,
  InsightsTracesResponseDto,
  LeftOutRunsResponseDto,
  LineResponseDto,
  ListInsightsTracesData,
  MoneyResponseDto,
  PersonNameResponseDto,
  PurposeSliceResponseDto,
  RunFailureSummaryResponseDto,
  RunTallyResponseDto,
  SignalReadingResponseDto,
  SpreadResponseDto,
  StationFlowResponseDto,
  StationReportResponseDto,
  StationWorthImprovingResponseDto,
  TallyDeltasResponseDto,
  TallySeenResponseDto,
  TaskFailureSummaryResponseDto,
} from '@/lib/api';
import type { TargetStation } from '@/lib/chat';
import { formatHarness } from '@/lib/harness-name';
import { LANGUAGE, t } from '@/lib/i18n';
import { formatShortDuration, spentIn } from '@/lib/inbox';
import {
  PULL_REQUEST_FILTER_KEYS,
  type PullRequestFilterKey,
  pullRequestFilterOf,
} from '@/lib/insights-pull-requests';
import { type NestedHeading, SPREAD } from '@/lib/nested-table';
import { nonEmpty } from '@/lib/non-empty';
import { isKeyOf, isOneOf, keysOf } from '@/lib/one-of';
import { formatPercent } from '@/lib/percent';
import { RANGES, type Range, rangeOf } from '@/lib/range';
import { teamSectionPath } from '@/lib/team';
import { fitToWidth } from '@/lib/textFit';

export type InsightsOverview = InsightsOverviewResponseDto;
export type InsightsFlow = InsightsFlowResponseDto;
export type InsightsStations = InsightsStationsResponseDto;
export type InsightsPeople = InsightsPeopleResponseDto;
export type InsightsCost = InsightsCostResponseDto;
export type InsightsTraces = InsightsTracesResponseDto;
export type InsightsTrace = InsightsTraceResponseDto;
type TraceRun = InsightsTrace['runs'][number];
export type Headline = HeadlineResponseDto;
export type HeadlineChanges = HeadlineDeltasResponseDto;
export type Money = MoneyResponseDto;
export type Spread = SpreadResponseDto;
export type DayOutput = DayOutputResponseDto;
export type WorthImproving = StationWorthImprovingResponseDto;

export type LeftOutRuns = LeftOutRunsResponseDto;

type LeftOutCause = LeftOutRuns['cause'];

const ONLY_LEFT_OUT: Record<LeftOutCause, (runs: number) => string> = {
  refused: (runs) =>
    t('insights.insights.notCounted.refused', {
      count: runs,
      runs: formatCount(runs),
    }),
  setup: (runs) =>
    t('insights.insights.notCounted.setup', {
      count: runs,
      runs: formatCount(runs),
    }),
  infrastructure: (runs) =>
    t('insights.insights.notCounted.infrastructure', {
      count: runs,
      runs: formatCount(runs),
    }),
  cancelled: (runs) =>
    t('insights.insights.notCounted.cancelled', {
      count: runs,
      runs: formatCount(runs),
    }),
};

const LEFT_OUT_BY_CAUSE: Record<LeftOutCause, (runs: number) => string> = {
  refused: (runs) =>
    t('insights.insights.leftOut.refused', {
      count: runs,
      runs: formatCount(runs),
    }),
  setup: (runs) =>
    t('insights.insights.leftOut.setup', {
      count: runs,
      runs: formatCount(runs),
    }),
  infrastructure: (runs) =>
    t('insights.insights.leftOut.infrastructure', {
      count: runs,
      runs: formatCount(runs),
    }),
  cancelled: (runs) =>
    t('insights.insights.leftOut.cancelled', {
      count: runs,
      runs: formatCount(runs),
    }),
};

export const runsCounted = (runs: number): string =>
  t('insights.insights.runCount', {
    count: runs,
    runs: formatCount(runs),
  });

export const leftOutNote = (leftOut: readonly LeftOutRuns[]): string | null => {
  const runs = leftOut.reduce((sum, each) => sum + each.runs, 0);
  const only = leftOut.length === 1 ? leftOut[0] : null;

  if (runs === 0) {
    return null;
  }

  if (only) {
    return ONLY_LEFT_OUT[only.cause](runs);
  }

  return t('insights.insights.notCounted.severalCauses', {
    count: runs,
    runs: formatCount(runs),
    why: leftOut
      .map((each) => LEFT_OUT_BY_CAUSE[each.cause](each.runs))
      .join(', '),
  });
};

export type SignalReading = SignalReadingResponseDto;
export type Flow = FlowResponseDto;
export type StationFlow = StationFlowResponseDto;
export type StationReport = StationReportResponseDto;
export type DayTally = DayTallyResponseDto;
export type TaskFailureSummary = TaskFailureSummaryResponseDto;
export type RunFailureSummary = RunFailureSummaryResponseDto;
export type CostSlice = CostSliceResponseDto;
export type CostFlowNode = CostFlowNodeResponseDto;
export type CostFlowLink = CostFlowLinkResponseDto;
export type PersonName = PersonNameResponseDto;

export type InsightsPeriod = InsightsOverview['period']['name'];

const PERIOD_IDS: readonly InsightsPeriod[] = ['7d', '30d', '90d'];

export const DEFAULT_PERIOD: InsightsPeriod = '30d';

export const PERIOD_RANGES: readonly Range[] = RANGES.filter((range) =>
  isOneOf(PERIOD_IDS, range.id),
);

export const asPeriod = (raw: string | null): InsightsPeriod =>
  PERIOD_IDS.find((each) => each === raw) ?? DEFAULT_PERIOD;

export const stationAnchor = (stationId: string): string =>
  `station-${stationId}`;

export const INSIGHTS_TABS = [
  { id: 'overview', label: t('insights.insights.tab.overview') },
  { id: 'cost', label: t('insights.insights.tab.cost') },
  { id: 'people', label: t('insights.insights.tab.people') },
  { id: 'productivity', label: t('insights.insights.tab.productivity') },
  { id: 'stations', label: t('insights.insights.tab.stations') },
  { id: 'tools', label: t('insights.insights.tab.tools') },
  { id: 'patterns', label: t('insights.insights.tab.patterns') },
  { id: 'traces', label: t('insights.insights.tab.traces') },
] as const;

export type InsightsTab = (typeof INSIGHTS_TABS)[number]['id'];

const DEFAULT_TAB: InsightsTab = 'overview';

const asTab = (raw: string | null): InsightsTab =>
  INSIGHTS_TABS.find((each) => each.id === raw)?.id ?? DEFAULT_TAB;

type TraceQuery = NonNullable<ListInsightsTracesData['query']>;

export type RunEnding = NonNullable<TraceRun['ending']>;

export const RUN_ENDINGS: readonly RunEnding[] = [
  'completed',
  'failed',
  'stopped',
  'exhausted',
  'cancelled',
  'superseded',
];

export type RunPullRequestState = NonNullable<TraceQuery['pullRequestState']>;

export type RunHumanAction = NonNullable<TraceQuery['humanAction']>;

export type RunResolution = NonNullable<TraceQuery['resolution']>;

const MAX_TASK_IDS = 200;

const RUN_FILTER_KEYS = [
  'lineId',
  'stationId',
  'outcome',
  'pullRequestState',
  'humanAction',
  'resolution',
  'asked',
  'harness',
  'model',
  'repository',
  'fingerprint',
  'taskId',
  'taskIds',
  'personId',
  'day',
  'week',
  'skillEnabled',
  'skillUsed',
  'server',
  'serverFailed',
  'failedAfter',
  'dismissedTool',
  'dismissedServer',
] as const;

export type RunFilterKey = (typeof RUN_FILTER_KEYS)[number];

const PATTERN_KEYS = ['pattern'] as const;

type PatternKey = (typeof PATTERN_KEYS)[number];

export type InsightsFilter = {
  readonly [key in RunFilterKey | PullRequestFilterKey | PatternKey]?: string;
};

export type RunFilter = Pick<InsightsFilter, RunFilterKey>;

export type InsightsView = {
  readonly tab: InsightsTab;
  readonly period: InsightsPeriod;
  readonly filter: InsightsFilter;
  readonly page: number;
};

const LISTED_TABS: readonly InsightsTab[] = ['productivity'];

const filterKeysOf = (tab: InsightsTab): readonly (keyof InsightsFilter)[] => {
  switch (tab) {
    case 'traces':
      return RUN_FILTER_KEYS;
    case 'productivity':
      return PULL_REQUEST_FILTER_KEYS;
    case 'patterns':
      return PATTERN_KEYS;
    case 'overview':
    case 'stations':
    case 'people':
    case 'cost':
    case 'tools':
    default:
      return [];
  }
};

const pageOf = (raw: string | null): number => {
  const requested = Number(raw);
  return Number.isInteger(requested) && requested > 1 ? requested : 1;
};

const runFilterOf = (params: URLSearchParams): RunFilter =>
  Object.fromEntries(
    RUN_FILTER_KEYS.flatMap((key) => {
      const value = params.get(key);

      if (!nonEmpty(value)) {
        return [];
      }
      if (key === 'outcome' && !isOneOf(RUN_ENDINGS, value)) {
        return [];
      }
      if (
        key === 'pullRequestState' &&
        !Object.hasOwn(PULL_REQUEST_STATES, value)
      ) {
        return [];
      }
      if (key === 'humanAction' && !Object.hasOwn(HUMAN_ACTIONS, value)) {
        return [];
      }
      if (key === 'resolution' && !Object.hasOwn(RESOLUTIONS, value)) {
        return [];
      }
      if (key === 'asked' && value !== 'true') {
        return [];
      }

      return [[key, value] as const];
    }),
  );

const patternFilterOf = (params: URLSearchParams): InsightsFilter => {
  const pattern = params.get('pattern');
  return nonEmpty(pattern) ? { pattern } : {};
};

export const patternOf = (view: InsightsView): string | null => {
  const { pattern } = view.filter;
  return view.tab === 'patterns' && nonEmpty(pattern) ? pattern : null;
};

const filterOf = (
  tab: InsightsTab,
  params: URLSearchParams,
): InsightsFilter => {
  switch (tab) {
    case 'traces':
      return runFilterOf(params);
    case 'productivity':
      return pullRequestFilterOf(params);
    case 'patterns':
      return patternFilterOf(params);
    case 'overview':
    case 'stations':
    case 'people':
    case 'cost':
    case 'tools':
    default:
      return {};
  }
};

export const viewOf = (params: URLSearchParams): InsightsView => {
  const tab = asTab(params.get('tab'));

  return {
    tab,
    period: asPeriod(params.get('period')),
    filter: filterOf(tab, params),
    page: LISTED_TABS.includes(tab) ? pageOf(params.get('page')) : 1,
  };
};

export const paramsOf = (view: InsightsView): Record<string, string> =>
  Object.fromEntries([
    ...(view.tab === DEFAULT_TAB ? [] : [['tab', view.tab] as const]),
    ...(view.period === DEFAULT_PERIOD
      ? []
      : [['period', view.period] as const]),
    ...filterKeysOf(view.tab).flatMap((key) => {
      const value = view.filter[key];
      return nonEmpty(value) ? [[key, value] as const] : [];
    }),
    ...(LISTED_TABS.includes(view.tab) && view.page > 1
      ? [['page', String(view.page)] as const]
      : []),
  ]);

export const insightsPath = (
  slug: string,
  teamId: string,
  view: InsightsView,
): string => {
  const query = new URLSearchParams(paramsOf(view)).toString();
  const base = teamSectionPath(slug, teamId, 'insights');

  return query ? `${base}?${query}` : base;
};

export const narrowedBy = (filter: RunFilter): RunFilterKey[] =>
  RUN_FILTER_KEYS.filter((key) => Boolean(filter[key]));

const NOTHING_PRICED = t('insights.insights.noPricedRuns');

const MIXED_CURRENCIES = t('insights.insights.mixedCurrencies');

export const whyNoSpend = (mixedCurrencies: boolean): string =>
  mixedCurrencies ? MIXED_CURRENCIES : NOTHING_PRICED;

export const tasksDrill = (taskIds: readonly string[]): TileDrill =>
  taskIds.length > 0 && taskIds.length <= MAX_TASK_IDS
    ? { tab: 'traces', filter: { taskIds: taskIds.join(',') } }
    : undefined;

export const formatSpend = (spend: Money | null): string =>
  spend ? spentIn(spend.amount, spend.currency) : '–';

export const formatCount = (count: number): string => count.toLocaleString();

export const formatShare = formatPercent;

export const formatPer = (value: number | null): string =>
  value === null ? '–' : value.toFixed(1);

const HOUR_MS = 3_600_000;

const MINUTE_MS = 60_000;
const SECONDS_UP_TO = 10 * MINUTE_MS;

export const formatDuration = (ms: number): string => {
  if (ms < SECONDS_UP_TO) {
    return formatShortDuration(ms);
  }

  const minutes = Math.round(ms / MINUTE_MS);
  if (minutes < 60) {
    return t('common.duration.minutes', { minutes });
  }

  const hours = Math.round(ms / HOUR_MS);
  if (minutes < 24 * 60) {
    const whole = Math.floor(minutes / 60);
    const left = minutes % 60;
    return left
      ? t('common.duration.hoursMinutes', { hours: whole, minutes: left })
      : t('common.duration.hours', { hours: whole });
  }

  const days = Math.floor(hours / 24);
  const left = hours % 24;
  return left
    ? t('common.duration.daysHours', { days, hours: left })
    : t('common.duration.days', { days });
};

export const formatDurationOrNone = (ms: number | null): string =>
  ms === null ? '–' : formatDuration(ms);

export const formatMedian = (spread: Spread): string =>
  spread.p50Ms === null ? '–' : formatDuration(spread.p50Ms);

export const formatTail = (spread: Spread): string | null =>
  spread.p50Ms === null
    ? null
    : t('insights.insights.ninetiethPercentile', {
        duration: formatDurationOrNone(spread.p90Ms),
      });

export const formatSlowest = (spread: Spread): string | undefined =>
  spread.p90Ms === null
    ? undefined
    : t('insights.insights.slowestTenth', {
        duration: formatDuration(spread.p90Ms),
      });

export type Delta = DeltaResponseDto;

export type ShownDelta = {
  readonly shown: string;
  readonly tone: Delta['tone'];
};

const PERCENT_CHANGE = new Intl.NumberFormat(undefined, {
  style: 'percent',
  maximumFractionDigits: 0,
  signDisplay: 'exceptZero',
});

const POINTS = 100;

const pointsChanged = (by: number): string => {
  const points = by * POINTS;
  const size = Math.abs(points);
  const shown = size < 1 ? size.toFixed(1) : String(Math.round(size));

  return points > 0
    ? t('insights.insights.pointsUp', { points: shown })
    : t('insights.insights.pointsDown', { points: shown });
};

const changedBy = (change: Delta): string => {
  if (change.fromZero || change.by === null) {
    return t('insights.insights.upFromZero');
  }

  return change.unit === 'points'
    ? pointsChanged(change.by)
    : PERCENT_CHANGE.format(change.by);
};

export const shownDeltaOf = (change: Delta | null): ShownDelta | null =>
  change && {
    shown:
      change.direction === 'same'
        ? t('insights.insights.noChange')
        : changedBy(change),
    tone: change.tone,
  };

const NO_RUNS_BEFORE: ShownDelta = {
  shown: t('insights.insights.noRunsBefore'),
  tone: 'flat',
};

export const comparedDeltaOf = (
  changes: Pick<TallyDeltasResponseDto, 'runsBefore'>,
  change: Delta | null,
): ShownDelta | null =>
  changes.runsBefore === 0 ? NO_RUNS_BEFORE : shownDeltaOf(change);

type OutcomeChanges = Record<
  keyof TallyDeltasResponseDto['resolutions'] | 'merged',
  ShownDelta | null
>;

export const outcomeChangesOf = (
  changes: TallyDeltasResponseDto,
): OutcomeChanges => ({
  accepted: comparedDeltaOf(changes, changes.resolutions.accepted),
  sentBack: comparedDeltaOf(changes, changes.resolutions.sentBack),
  movedOn: comparedDeltaOf(changes, changes.resolutions.movedOn),
  failed: comparedDeltaOf(changes, changes.resolutions.failed),
  other: comparedDeltaOf(changes, changes.resolutions.other),
  merged: comparedDeltaOf(changes, changes.merged),
});

export type TileDrill =
  | { readonly tab: InsightsTab; readonly filter?: InsightsFilter }
  | undefined;

export type PurposeSlice = PurposeSliceResponseDto;

export const SPEND_PURPOSE_LABELS: Record<PurposeSlice['purpose'], string> = {
  'task-runs': t('insights.insights.purpose.taskRuns'),
  'agent-chats': t('insights.insights.purpose.agentChats'),
  'change-review': t('insights.insights.purpose.changeReview'),
  judging: t('insights.insights.purpose.judging'),
  replays: t('insights.insights.purpose.replays'),
  searches: t('insights.insights.purpose.searches'),
  maintenance: t('insights.insights.purpose.maintenance'),
  other: t('insights.insights.purpose.other'),
};

export const PURPOSE_TITLE = t('insights.insights.purposeTitle');

export const PURPOSE_NOTE = t('insights.insights.purposeDescription');

export const PURPOSE_HEADINGS: readonly NestedHeading[] = [
  {
    label: t('insights.insights.paidFor'),
    indent: 'edge',
    size: 'minmax(8rem,3fr)',
  },
  {
    label: t('insights.insights.share'),
    numeric: true,
    size: 'minmax(7rem,1fr)',
  },
  { label: t('insights.insights.runs'), numeric: true, size: SPREAD },
  { label: t('insights.insights.spend'), numeric: true, size: SPREAD },
];

export const RUN_SLICES_NOTE = t('insights.insights.spendByDescription');

const runsPaidFor = (purposes: readonly PurposeSlice[]): number =>
  purposes.reduce((total, each) => total + each.runs, 0);

export type HeadlineTile = {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly detail?: string;
  readonly tooltip?: string;
  readonly delta: ShownDelta | null;
  readonly drill: TileDrill;
};

const SPEND_NOTE = t('insights.insights.spendTooltip');

const spendDetailOf = (runs: number): string =>
  t('insights.insights.overRuns', { count: runs, runs: formatCount(runs) });

export const headlineTiles = (
  now: Headline,
  changes: HeadlineChanges,
  purposes: readonly PurposeSlice[] = [],
): HeadlineTile[] => [
  {
    id: 'spend',
    label: t('insights.insights.spend'),
    value: formatSpend(now.spend),
    detail: now.spend
      ? spendDetailOf(purposes.length > 0 ? runsPaidFor(purposes) : now.runs)
      : whyNoSpend(now.mixedCurrencies),
    tooltip: SPEND_NOTE,
    delta: shownDeltaOf(changes.spend),
    drill: { tab: 'traces' },
  },
  {
    id: 'merged',
    label: t('insights.insights.prsMerged'),
    value: formatCount(now.mergedPullRequests),
    detail: t('insights.insights.closedUnmerged', {
      closed: formatCount(now.closedPullRequests),
    }),
    delta: shownDeltaOf(changes.mergedPullRequests),
    drill: tasksDrill(now.mergedTaskIds),
  },
  {
    id: 'merge-rate',
    label: t('insights.insights.mergeRate'),
    value: formatShare(now.mergeRate),
    delta: shownDeltaOf(changes.mergeRate),
    drill: undefined,
  },
  {
    id: 'cost-per-merge',
    label: t('insights.insights.costPerMergedPr'),
    value: formatSpend(now.costPerMerge),
    tooltip: t('insights.insights.mergedPrCostTooltip'),
    delta: shownDeltaOf(changes.costPerMerge),
    drill: { tab: 'cost' },
  },
  {
    id: 'task-to-merge',
    label: t('insights.insights.taskToMerge'),
    value: formatDurationOrNone(now.taskToMerge.p50Ms),
    tooltip:
      now.taskToMerge.p90Ms === null
        ? undefined
        : t('insights.insights.slowestTenth', {
            duration: formatDuration(now.taskToMerge.p90Ms),
          }),
    delta: shownDeltaOf(changes.taskToMerge),
    drill: tasksDrill(now.mergedTaskIds),
  },
  {
    id: 'actions-per-task',
    label: t('insights.insights.actionsPerTask'),
    value: formatPer(now.actionsPerTask),
    tooltip: t('insights.insights.actionsPerTaskTooltip', {
      count: now.actions,
      actions: formatCount(now.actions),
    }),
    detail: t('insights.insights.overTasks', {
      count: now.tasks,
      tasks: formatCount(now.tasks),
    }),
    delta: shownDeltaOf(changes.actionsPerTask),
    drill: { tab: 'people' },
  },
  {
    id: 'people',
    label: t('insights.insights.activePeople'),
    value: formatCount(now.activePeople),
    delta: shownDeltaOf(changes.activePeople),
    drill: { tab: 'people' },
  },
];

export type NamedStation = TargetStation & {
  readonly kind: LineResponseDto['stations'][number]['kind'];
  readonly color: string;
  readonly position: number;
  readonly count: number;
  readonly ends: boolean;
};

export type StationNames = ReadonlyMap<string, NamedStation>;

export const namedStationOf = (
  line: LineResponseDto,
  station: LineResponseDto['stations'][number],
): NamedStation => ({
  lineId: line.id,
  lineKey: line.key,
  lineName: line.name,
  stationId: station.id,
  stationKey: station.key,
  stationName: station.name,
  kind: station.kind,
  color: station.color,
  position: station.position,
  count: line.stations.length,
  ends: station.ends,
});

export const stationNamesOf = (
  lines: readonly LineResponseDto[] | undefined,
): StationNames =>
  new Map(
    (lines ?? []).flatMap((line) =>
      line.stations.map((station) => [
        station.id,
        namedStationOf(line, station),
      ]),
    ),
  );

const REMOVED_STATION = t('insights.insights.removedStation');

const AGENT_CHATS = t('insights.insights.agentChats');

const TOOL_MODELS = t('insights.insights.toolModels');

export const formatStation = (names: StationNames, stationId: string): string =>
  names.get(stationId)?.stationName ?? REMOVED_STATION;

export const targetStationOf = (named: NamedStation): TargetStation => ({
  lineId: named.lineId,
  lineKey: named.lineKey,
  lineName: named.lineName,
  stationId: named.stationId,
  stationKey: named.stationKey,
  stationName: named.stationName,
});

export const formatPerson = (
  people: readonly PersonName[],
  personId: string | null,
): string => {
  if (personId === null) {
    return t('insights.insights.noOne');
  }

  return (
    people.find((each) => each.personId === personId)?.name ??
    t('insights.insights.formerMember')
  );
};

const HARNESS_DEFAULT = t('insights.insights.harnessDefault');

const NO_REPOSITORY = t('insights.insights.noRepository');

export const formatModel = (model: string | null): string =>
  model ?? HARNESS_DEFAULT;

const formatRepository = (repository: string | null): string =>
  repository ?? NO_REPOSITORY;

export const dayOf = (at: string): string => at.slice(0, 10);

const SIGNALS: Record<SignalReading['signal'], string> = {
  'sent-back': t('insights.insights.signalName.sentBack'),
  'checks-failed': t('insights.insights.signalName.checksFailed'),
  'run-failures': t('insights.insights.signalName.runFailures'),
  'task-failures': t('insights.insights.signalName.taskFailures'),
  cost: t('insights.insights.signalName.cost'),
};

export const signalLabel = (signal: SignalReading['signal']): string =>
  SIGNALS[signal];

export const signalValue = (
  reading: SignalReading,
  value: number | null,
): string => {
  if (value === null) {
    return '–';
  }
  if (reading.signal === 'cost') {
    return nonEmpty(reading.currency)
      ? spentIn(value, reading.currency)
      : value.toFixed(2);
  }
  if (reading.signal === 'task-failures') {
    return value.toFixed(2);
  }

  return formatShare(value);
};

const SIGNAL_ROOM = 1.1;

const TIDY_STEPS = [1, 2, 2.5, 5, 10];

const SHARES = new Set<SignalReading['signal']>([
  'sent-back',
  'checks-failed',
  'run-failures',
]);

const tidyAbove = (value: number): number => {
  const power = 10 ** Math.floor(Math.log10(value));
  const step = TIDY_STEPS.find((each) => each * power >= value) ?? 10;

  return step * power;
};

export const signalScale = (reading: SignalReading): number => {
  const max = Math.max(
    reading.now,
    reading.before ?? 0,
    reading.team ?? 0,
    reading.flaggedAbove,
  );

  if (max <= 0) {
    return 1;
  }

  const tidy = tidyAbove(max * SIGNAL_ROOM);

  return SHARES.has(reading.signal) ? Math.min(tidy, 1) : tidy;
};

export const signalPlace = (reading: SignalReading, value: number): number =>
  value / signalScale(reading);

export const signalTick = (reading: SignalReading, value: number): string => {
  if (SHARES.has(reading.signal)) {
    return formatShare(value);
  }

  const number = value.toLocaleString(LANGUAGE, { maximumFractionDigits: 2 });

  return reading.signal === 'cost' && nonEmpty(reading.currency)
    ? value.toLocaleString(LANGUAGE, {
        style: 'currency',
        currency: reading.currency,
        maximumFractionDigits: 2,
        minimumFractionDigits: 0,
      })
    : number;
};

export const formatSignal = (reading: SignalReading): string => {
  const signal = signalLabel(reading.signal);
  const now = signalValue(reading, reading.now);
  const before = signalValue(reading, reading.before);
  const team = signalValue(reading, reading.team);

  if (reading.before !== null && reading.team !== null) {
    return t('insights.insights.signalReadingWithBoth', {
      signal,
      now,
      before,
      team,
    });
  }
  if (reading.before !== null) {
    return t('insights.insights.signalReadingWithBefore', {
      signal,
      now,
      before,
    });
  }

  return reading.team === null
    ? t('insights.insights.signalReading', { signal, now })
    : t('insights.insights.signalReadingWithTeam', { signal, now, team });
};

export const formatTaskFailure = (failure: TaskFailureSummary): string =>
  `${failure.source}, ${failure.code}`;

export const timedOutNote = (timedOut: number): string | null =>
  timedOut === 0
    ? null
    : t('insights.insights.timedOutRuns', {
        count: timedOut,
        timedOut: formatCount(timedOut),
      });

export const formatRunFailure = (failure: RunFailureSummary): string =>
  failure.failure ?? t('insights.insights.noReasonGiven');

export type TrendPoint = {
  readonly day: string;
  readonly runs: number;
  readonly failed: number;
};

export const trendOf = (trend: readonly DayTally[]): TrendPoint[] =>
  trend.map((each) => ({
    day: each.day,
    runs: each.tally.runs,
    failed: each.tally.failed,
  }));

export type WaitRow = {
  readonly stationId: string;
  readonly label: string;
  readonly queued: number;
  readonly running: number;
  readonly inbox: number;
};

export const waitRows = (
  stations: readonly StationFlow[],
  names: StationNames,
): WaitRow[] =>
  stations.map((each) => ({
    stationId: each.stationId,
    label: formatStation(names, each.stationId),
    queued: each.queued.p50Ms ?? 0,
    running: each.running.p50Ms ?? 0,
    inbox: each.inbox.p50Ms ?? 0,
  }));

export type CostDimension = 'harness' | 'model' | 'station' | 'repository';

export const COST_DIMENSIONS: readonly {
  readonly id: CostDimension;
  readonly label: string;
}[] = [
  { id: 'harness', label: t('insights.insights.harness') },
  { id: 'model', label: t('insights.insights.model') },
  { id: 'station', label: t('insights.insights.station') },
  { id: 'repository', label: t('insights.insights.repository') },
];

export const slicesOf = (
  cost: InsightsCost['cost'],
  dimension: CostDimension,
): readonly CostSlice[] =>
  ({
    harness: cost.byHarness,
    model: cost.byModel,
    station: cost.byStation,
    repository: cost.byRepository,
  })[dimension];

export type SliceNamer = (
  kind: CostSlice['kind'],
  key: string | null,
) => string;

export const sliceNamer =
  (
    names: StationNames,
    harnesses: readonly HarnessResponseDto[] | undefined,
  ): SliceNamer =>
  (kind, key) => {
    switch (kind) {
      case 'harness':
        return key === null ? '–' : formatHarness(harnesses, key);
      case 'model':
        return formatModel(key);
      case 'station':
        return key === null ? REMOVED_STATION : formatStation(names, key);
      case 'agent-chats':
        return AGENT_CHATS;
      case 'tool-models':
        return TOOL_MODELS;
      case 'repository':
        return formatRepository(key);
    }
  };

const FILTER_BY_DIMENSION: Record<CostDimension, RunFilterKey> = {
  harness: 'harness',
  model: 'model',
  station: 'stationId',
  repository: 'repository',
};

const DEFAULT_MODEL_FILTER = '~default';

const NO_REPOSITORY_FILTER = 'none';

export const NO_SERVER_FILTER = 'none';

const NO_SERVER = t('insights.insights.noServer');

const NONE_BY_DIMENSION: Record<CostDimension, string | null> = {
  harness: null,
  model: DEFAULT_MODEL_FILTER,
  station: null,
  repository: NO_REPOSITORY_FILTER,
};

export const sliceFilter = (
  dimension: CostDimension,
  key: string | null,
): RunFilter | null => {
  const value = key ?? NONE_BY_DIMENSION[dimension];

  return value === null ? null : { [FILTER_BY_DIMENSION[dimension]]: value };
};

type SankeyNodeShown = {
  readonly name: string;
  readonly kind: CostFlowNode['kind'];
};

export type SankeyShown = {
  readonly nodes: SankeyNodeShown[];
  readonly links: { source: number; target: number; value: number }[];
};

export const sankeyOf = (
  nodes: readonly CostFlowNode[],
  links: readonly CostFlowLink[],
  named: SliceNamer,
): SankeyShown => {
  const at = new Map(nodes.map((node, index) => [node.id, index]));

  return {
    nodes: nodes.map((node) => ({
      name: named(node.kind, node.key),
      kind: node.kind,
    })),
    links: links.flatMap((link) => {
      const source = at.get(link.source);
      const target = at.get(link.target);

      return source === undefined || target === undefined || link.amount <= 0
        ? []
        : [{ source, target, value: link.amount }];
    }),
  };
};

const SANKEY_DEPTH: Record<CostFlowNode['kind'], number> = {
  model: 0,
  'tool-models': 0,
  station: 1,
  'agent-chats': 1,
  repository: 2,
};

const SANKEY_LABEL_GAP = 6;
const SANKEY_LABEL_SLACK = 4;
const SANKEY_MIN_DIAGRAM = 120;

export type SankeyLayout = {
  readonly left: number;
  readonly right: number;
  readonly names: string[];
};

export const sankeyLayout = (
  shown: SankeyShown,
  width: number,
  measure: (text: string) => number,
  cap: number,
  currency: string,
): SankeyLayout => {
  const values = shown.nodes.map((_, index) => {
    const into = shown.links
      .filter((link) => link.target === index)
      .reduce((sum, link) => sum + link.value, 0);
    const out = shown.links
      .filter((link) => link.source === index)
      .reduce((sum, link) => sum + link.value, 0);

    return Math.max(into, out);
  });
  const amounts = values.map(
    (value) => SANKEY_LABEL_GAP + measure(spentIn(value, currency)),
  );
  const room = (depth: number, name: (index: number) => string) =>
    Math.max(
      0,
      ...shown.nodes.flatMap((node, index) =>
        SANKEY_DEPTH[node.kind] === depth
          ? [
              SANKEY_LABEL_GAP +
                SANKEY_LABEL_SLACK +
                measure(name(index)) +
                (amounts[index] ?? 0),
            ]
          : [],
      ),
    );

  const left = Math.ceil(room(0, (index) => shown.nodes[index]?.name ?? ''));
  const limit = Math.max(0, Math.min(cap, width - left - SANKEY_MIN_DIAGRAM));
  const right = Math.ceil(
    Math.min(
      limit,
      room(SANKEY_DEPTH.repository, (index) => shown.nodes[index]?.name ?? ''),
    ),
  );

  const names = shown.nodes.map((node, index) => {
    if (SANKEY_DEPTH[node.kind] !== SANKEY_DEPTH.repository) {
      return node.name;
    }

    const spare =
      right - SANKEY_LABEL_GAP - SANKEY_LABEL_SLACK - (amounts[index] ?? 0);

    return fitToWidth(node.name, measure, spare);
  });

  return { left, right, names };
};

export type FlowLinkRow = {
  readonly stage: string;
  readonly from: string;
  readonly to: string;
  readonly amount: number;
};

const STAGE_NAMES: Record<CostFlowNode['kind'], string> = {
  model: t('insights.insights.flowStage.model'),
  'tool-models': t('insights.insights.flowStage.model'),
  station: t('insights.insights.flowStage.station'),
  'agent-chats': t('insights.insights.flowStage.agentChats'),
  repository: t('insights.insights.flowStage.repository'),
};

const nodeAt = (
  shown: SankeyShown,
  index: number,
): SankeyNodeShown | undefined => shown.nodes[index];

export const flowLinkRows = (shown: SankeyShown): FlowLinkRow[] =>
  shown.links.map((link) => {
    const source = nodeAt(shown, link.source);
    const target = nodeAt(shown, link.target);

    return {
      stage: source !== undefined ? STAGE_NAMES[source.kind] : '–',
      from: source?.name ?? '–',
      to: target?.name ?? '–',
      amount: link.value,
    };
  });

type Paged = {
  readonly total: number;
  readonly page: number;
  readonly size: number;
};

export const pageShownOf = (paged: Paged, none: string): string => {
  if (paged.total === 0) {
    return none;
  }

  const first = (paged.page - 1) * paged.size + 1;
  const last = Math.min(paged.page * paged.size, paged.total);

  return t('insights.insights.pageRange', {
    first: formatCount(first),
    last: formatCount(last),
    total: formatCount(paged.total),
  });
};

export const lastPageOf = (paged: Paged): number =>
  Math.max(Math.ceil(paged.total / Math.max(paged.size, 1)), 1);

const FILTER_LABELS: Record<RunFilterKey, string> = {
  lineId: t('insights.insights.filter.lineId'),
  stationId: t('insights.insights.filter.stationId'),
  outcome: t('insights.insights.filter.outcome'),
  pullRequestState: t('insights.insights.filter.pullRequestState'),
  humanAction: t('insights.insights.filter.humanAction'),
  resolution: t('insights.insights.filter.resolution'),
  asked: t('insights.insights.filter.asked'),
  harness: t('insights.insights.filter.harness'),
  model: t('insights.insights.filter.model'),
  repository: t('insights.insights.filter.repository'),
  fingerprint: t('insights.insights.filter.fingerprint'),
  taskId: t('insights.insights.filter.taskId'),
  taskIds: t('insights.insights.filter.taskIds'),
  personId: t('insights.insights.filter.personId'),
  day: t('insights.insights.filter.day'),
  week: t('insights.insights.filter.week'),
  skillEnabled: t('insights.insights.filter.skillEnabled'),
  skillUsed: t('insights.insights.filter.skillUsed'),
  server: t('insights.insights.filter.server'),
  serverFailed: t('insights.insights.filter.serverFailed'),
  failedAfter: t('insights.insights.filter.failedAfter'),
  dismissedTool: t('insights.insights.filter.dismissedTool'),
  dismissedServer: t('insights.insights.filter.dismissedServer'),
};

export const filterLabel = (key: RunFilterKey): string => FILTER_LABELS[key];

// The filter as a sentence names it.
const FILTER_NAMES: Record<RunFilterKey, string> = {
  lineId: t('insights.runFilterNames.lineId'),
  stationId: t('insights.runFilterNames.stationId'),
  outcome: t('insights.runFilterNames.outcome'),
  pullRequestState: t('insights.runFilterNames.pullRequestState'),
  humanAction: t('insights.runFilterNames.humanAction'),
  resolution: t('insights.runFilterNames.resolution'),
  asked: t('insights.runFilterNames.asked'),
  harness: t('insights.runFilterNames.harness'),
  model: t('insights.runFilterNames.model'),
  repository: t('insights.runFilterNames.repository'),
  fingerprint: t('insights.runFilterNames.fingerprint'),
  taskId: t('insights.runFilterNames.taskId'),
  taskIds: t('insights.runFilterNames.taskIds'),
  personId: t('insights.runFilterNames.personId'),
  day: t('insights.runFilterNames.day'),
  week: t('insights.runFilterNames.week'),
  skillEnabled: t('insights.runFilterNames.skillEnabled'),
  skillUsed: t('insights.runFilterNames.skillUsed'),
  server: t('insights.runFilterNames.server'),
  serverFailed: t('insights.runFilterNames.serverFailed'),
  failedAfter: t('insights.runFilterNames.failedAfter'),
  dismissedTool: t('insights.runFilterNames.dismissedTool'),
  dismissedServer: t('insights.runFilterNames.dismissedServer'),
};

export const filterName = (key: RunFilterKey): string => FILTER_NAMES[key];

const PULL_REQUEST_STATES: Record<RunPullRequestState, string> = {
  merged: t('insights.insights.pullRequestState.merged'),
  closed: t('insights.insights.pullRequestState.closed'),
  open: t('insights.insights.pullRequestState.open'),
};

const HUMAN_ACTIONS: Record<RunHumanAction, string> = {
  started: t('insights.insights.humanAction.started'),
  parked: t('insights.insights.humanAction.parked'),
  accepted: t('insights.insights.humanAction.accepted'),
  answered: t('insights.insights.humanAction.answered'),
  'sent-back': t('insights.insights.humanAction.sentBack'),
  'held-as-wrong': t('insights.insights.humanAction.heldAsWrong'),
};

export const RUN_PULL_REQUEST_STATES: readonly RunPullRequestState[] =
  keysOf(PULL_REQUEST_STATES);

export const RUN_HUMAN_ACTIONS: readonly RunHumanAction[] =
  keysOf(HUMAN_ACTIONS);

export const humanActionLabelOf = (action: RunHumanAction): string =>
  HUMAN_ACTIONS[action];

const RESOLUTIONS: Record<RunResolution, string> = {
  accepted: t('insights.insights.resolution.accepted'),
  'sent-back': t('insights.insights.resolution.sentBack'),
  'moved-on': t('insights.insights.resolution.movedOn'),
  failed: t('insights.insights.resolution.failed'),
  other: t('insights.insights.resolution.other'),
};

export const RUN_RESOLUTIONS: readonly RunResolution[] = keysOf(RESOLUTIONS);

export const resolutionLabelOf = (resolution: RunResolution): string =>
  RESOLUTIONS[resolution];

export const formatFilterValue = (key: RunFilterKey, value: string): string => {
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- every other key shows its value as it is
  switch (key) {
    case 'model':
      return value === DEFAULT_MODEL_FILTER ? HARNESS_DEFAULT : value;
    case 'repository':
      return value === NO_REPOSITORY_FILTER ? NO_REPOSITORY : value;
    case 'dismissedServer':
      return value === NO_SERVER_FILTER ? NO_SERVER : value;
    case 'taskIds':
      return t('insights.insights.taskCount', {
        count: value.split(',').filter(Boolean).length,
      });
    case 'pullRequestState':
      return isKeyOf(PULL_REQUEST_STATES, value)
        ? PULL_REQUEST_STATES[value]
        : value;
    case 'humanAction':
      return isKeyOf(HUMAN_ACTIONS, value) ? HUMAN_ACTIONS[value] : value;
    case 'resolution':
      return isKeyOf(RESOLUTIONS, value) ? RESOLUTIONS[value] : value;
    case 'asked':
      return t('insights.insights.yes');
    case 'fingerprint':
      return value.slice(0, 8);
    default:
      return value;
  }
};

export const formatCache = (share: number | null): string =>
  share === null ? t('insights.insights.notReported') : formatShare(share);

export type TallyTile = HeadlineTile & { readonly trend?: readonly number[] };

const counted = (
  id: string,
  label: string,
  now: number,
  seen: boolean,
  change: ShownDelta | null,
  drill?: TileDrill,
): TallyTile[] =>
  seen
    ? [
        {
          id,
          label,
          value: formatCount(now),
          delta: change,
          drill,
        },
      ]
    : [];

export const SUCCESS_LABEL = t('insights.insights.stationSuccess');

const SUCCESS_NOTE = t('insights.insights.stationSuccessTooltip');

type SuccessTally = Pick<
  RunTallyResponseDto,
  'successRate' | 'stationOutcomes'
>;

export const formatSuccess = ({ successRate }: SuccessTally): string =>
  successRate === null ? '–' : formatShare(successRate);

export const successTile = (
  now: SuccessTally,
  change: ShownDelta | null = null,
): TallyTile => ({
  id: 'success',
  label: SUCCESS_LABEL,
  value: formatSuccess(now),
  detail: t('insights.insights.cameBack', {
    cameBack: formatCount(now.stationOutcomes.cameBack),
  }),
  tooltip: SUCCESS_NOTE,
  delta: change,
  drill: undefined,
});

export const tallyTiles = (
  now: RunTallyResponseDto,
  seen: TallySeenResponseDto,
  changes: TallyDeltasResponseDto,
  trend: readonly TrendPoint[],
  filter: RunFilter = {},
): TallyTile[] => {
  const outcomes = outcomeChangesOf(changes);

  return [
    {
      id: 'runs',
      label: t('insights.insights.runs'),
      value: formatCount(now.runs),
      delta: comparedDeltaOf(changes, changes.runs),
      drill: { tab: 'traces', filter },
      trend: trend.map((day) => day.runs),
    },
    {
      id: 'failed',
      label: t('insights.insights.failed'),
      value: formatCount(now.failed),
      detail:
        now.failedRate === null
          ? undefined
          : t('insights.insights.failedRate', {
              failedRate: formatShare(now.failedRate),
            }),
      delta: comparedDeltaOf(changes, changes.failed),
      drill: { tab: 'traces', filter: { ...filter, outcome: 'failed' } },
      trend: trend.map((day) => day.failed),
    },
    successTile(now, comparedDeltaOf(changes, changes.successRate)),
    ...counted(
      'accepted',
      resolutionLabelOf('accepted'),
      now.resolutions.accepted,
      seen.accepted,
      outcomes.accepted,
      { tab: 'traces', filter: { ...filter, resolution: 'accepted' } },
    ),
    ...counted(
      'sent-back',
      resolutionLabelOf('sent-back'),
      now.resolutions.sentBack,
      seen.sentBack,
      outcomes.sentBack,
      { tab: 'traces', filter: { ...filter, resolution: 'sent-back' } },
    ),
    ...counted(
      'merged',
      t('insights.insights.merged'),
      now.merged,
      seen.merged,
      outcomes.merged,
    ),
    {
      id: 'cost',
      label: t('insights.insights.cost'),
      value: formatSpend(now.cost),
      delta: comparedDeltaOf(changes, changes.cost),
      drill: { tab: 'cost' },
    },
    {
      id: 'median',
      label: t('insights.insights.medianRun'),
      value: formatDurationOrNone(now.medianMs),
      tooltip:
        now.p90Ms === null
          ? undefined
          : t('insights.insights.slowestTenth', {
              duration: formatDuration(now.p90Ms),
            }),
      delta: comparedDeltaOf(changes, changes.median),
      drill: undefined,
    },
  ];
};

export const stationReportOf = (
  stations: InsightsStations | undefined,
  stationId: string,
): StationReport | undefined =>
  stations?.stations.find((each) => each.stationId === stationId);

export type FailureReasons = Pick<
  StationReport,
  'runFailures' | 'taskFailures'
>;

export const failedAny = (report: FailureReasons): boolean =>
  report.taskFailures.length > 0 || report.runFailures.length > 0;

export const insightsCrumbs = (view: InsightsView): BreadcrumbSegment[] => [
  { label: INSIGHTS_TABS.find((each) => each.id === view.tab)?.label ?? '' },
];

const signalHeadings = (indent: 'edge' | 'outer'): readonly NestedHeading[] => [
  { label: t('insights.insights.signal'), indent, size: 'minmax(10rem,1fr)' },
  {
    label: t('insights.insights.compared'),
    tooltip: t('insights.insights.comparedTooltip'),
    size: 'minmax(10rem,2fr)',
  },
  { label: t('insights.insights.thisPeriod'), numeric: true, size: SPREAD },
  { label: t('insights.insights.periodBefore'), numeric: true, size: SPREAD },
  { label: t('insights.insights.allStations'), numeric: true, size: SPREAD },
  { label: t('insights.insights.flaggedAbove'), numeric: true, size: SPREAD },
];

export const signalPrompt = (reading: SignalReading): string =>
  t('insights.insights.signalPrompt', {
    signal: formatSignal(reading),
  });

export const WORTH_IMPROVING_SPAN = rangeOf(DEFAULT_PERIOD).span;

export const worthImprovingNote = (period: InsightsPeriod): string =>
  t('insights.insights.stationAttentionDescription', {
    period: rangeOf(period).span,
  });

export const WORTH_IMPROVING_HEADINGS = signalHeadings('edge');

export const STATIONS_WORTH_IMPROVING_HEADINGS = signalHeadings('outer');

export const STATIONS_WORTH_IMPROVING_NOTE = t(
  'insights.insights.worthImprovingDescription',
);

export const OUTPUT_NOTE = t('insights.insights.outputDescription');

export const CACHE_HEADINGS: readonly NestedHeading[] = [
  {
    label: t('insights.insights.station'),
    indent: 'edge',
    size: 'minmax(10rem,2fr)',
  },
  { label: t('insights.insights.cacheShare'), numeric: true, size: SPREAD },
  { label: t('insights.insights.cacheRead'), numeric: true, size: SPREAD },
  { label: t('insights.insights.cacheWrite'), numeric: true, size: SPREAD },
  { label: t('insights.insights.input'), numeric: true, size: SPREAD },
];

export const CACHE_NOTE = t('insights.insights.cacheDescription');

export const COST_SANKEY_NOTE = t('insights.insights.costFlowDescription');

export const PEOPLE_HEADINGS: readonly NestedHeading[] = [
  {
    label: t('insights.insights.person'),
    indent: 'edge',
    size: 'minmax(10rem,2fr)',
  },
  {
    label: t('insights.insights.actions'),
    numeric: true,
    size: SPREAD,
    tooltip: t('insights.insights.actionsTooltip'),
  },
  { label: t('insights.insights.tasksOpened'), numeric: true, size: SPREAD },
  { label: t('insights.insights.chats'), numeric: true, size: SPREAD },
  { label: t('insights.insights.lastActive'), numeric: true, size: SPREAD },
];

export const ADOPTION_NOTE = t('insights.insights.adoptionTooltip');

export const TRUNCATED_TRACES = t('insights.insights.tracesTruncated');

export const WAITS_NOTE = t('insights.insights.waitsDescription');

export const DELIVERY_SCOPE = t('insights.insights.deliveryScope');

export const DELIVERY_NOTE = t('insights.insights.deliveryTooltip');

const SOME_STATIONS = 4;

export const workStationCount = (names: StationNames): number =>
  [...names.values()].filter((each) => each.kind === 'work').length ||
  SOME_STATIONS;

export const BY_STATION_NOTE = t('insights.insights.byStationDescription');

export const SLICE_TITLE = t('insights.insights.spendBy');

export const sliceHeadings = (heading: string): readonly NestedHeading[] => [
  { label: heading, indent: 'edge', size: 'minmax(8rem,3fr)' },
  {
    label: t('insights.insights.share'),
    numeric: true,
    size: 'minmax(7rem,1fr)',
  },
  { label: t('insights.insights.runs'), numeric: true, size: SPREAD },
  { label: t('insights.insights.spend'), numeric: true, size: SPREAD },
];
