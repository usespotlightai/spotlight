import type {
  FingerprintGroupResponseDto,
  MoneyResponseDto,
  RunTallyResponseDto,
  StationInsightsResponseDto,
  StationRunOutcomeResponseDto,
  TallyCountedResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import { formatShortDuration, spentIn } from '@/lib/inbox';
import {
  formatSuccess,
  humanActionLabelOf,
  resolutionLabelOf,
} from '@/lib/insights';
import { type NestedHeading, SPREAD } from '@/lib/nested-table';
import { rangeOf } from '@/lib/range';
import { type ActivityPeriod, LIVE_CONFIG } from '@/lib/station';

export type StationRunOutcome = StationRunOutcomeResponseDto;

export type StationTally = RunTallyResponseDto;

export type FingerprintGroup = FingerprintGroupResponseDto;

export type StationRunOutcomes = StationInsightsResponseDto;

type Ending = StationRunOutcome['ending'];

const ENDINGS: Record<Ending, string> = {
  completed: t('stations.stationInsights.ending.completed'),
  failed: t('stations.stationInsights.ending.failed'),
  stopped: t('stations.stationInsights.ending.stopped'),
  exhausted: t('stations.stationInsights.ending.exhausted'),
  cancelled: t('stations.stationInsights.ending.cancelled'),
  superseded: t('stations.stationInsights.ending.superseded'),
};

export const formatEnding = (ending: Ending): string => ENDINGS[ending];

export type OutcomeTone = 'done' | 'movedOn' | 'sentBack' | 'failed' | 'quiet';

const RESOLUTION_TONES: Record<StationRunOutcome['resolution'], OutcomeTone> = {
  accepted: 'done',
  'moved-on': 'movedOn',
  'sent-back': 'sentBack',
  failed: 'failed',
  other: 'quiet',
};

export const outcomeTone = (run: StationRunOutcome): OutcomeTone =>
  RESOLUTION_TONES[run.resolution];

export const resolutionLabel = (run: StationRunOutcome): string =>
  run.resolution === 'other'
    ? formatEnding(run.ending)
    : resolutionLabelOf(run.resolution);

const CHECKS: Record<NonNullable<StationRunOutcome['checks']>, string> = {
  passed: t('stations.stationInsights.checksResult.passed'),
  failed: t('stations.stationInsights.checksResult.failed'),
  skipped: t('stations.stationInsights.checksResult.skipped'),
};

export const formatChecks = (checks: StationRunOutcome['checks']): string =>
  checks ? CHECKS[checks] : '–';

export const formatHumanAction = (
  action: StationRunOutcome['humanAction'],
): string => (action ? humanActionLabelOf(action.kind) : '–');

const PULL_REQUEST_STATES: Record<
  NonNullable<StationRunOutcome['pullRequestState']>,
  string
> = {
  open: t('stations.stationInsights.pullRequestState.open'),
  merged: t('stations.stationInsights.pullRequestState.merged'),
  closed: t('stations.stationInsights.pullRequestState.closed'),
};

export const formatPullRequestState = (
  state: StationRunOutcome['pullRequestState'],
): string => (state ? PULL_REQUEST_STATES[state] : '–');

export const runSpent = (usage: StationRunOutcome['usage']): string =>
  usage !== null &&
  usage.cost !== null &&
  usage.currency !== null &&
  usage.currency !== ''
    ? spentIn(usage.cost, usage.currency)
    : '–';

export const formatRunDuration = (usage: StationRunOutcome['usage']): string =>
  usage !== null && usage.ms !== null ? formatShortDuration(usage.ms) : '–';

const formatCost = (cost: MoneyResponseDto | null): string =>
  cost ? spentIn(cost.amount, cost.currency) : '–';

const formatTallyDuration = (ms: number | null): string =>
  ms === null ? '–' : formatShortDuration(ms);

type TallyCounted = TallyCountedResponseDto;

type TallyColumnId =
  | keyof TallyCounted
  | 'runs'
  | 'success'
  | 'cameBack'
  | 'cost'
  | 'median'
  | 'p90';

export type TallyColumn = {
  readonly id: TallyColumnId;
  readonly label: string;
  readonly counted?: keyof TallyCounted;
  readonly render: (tally: StationTally) => string;
};

export const tallyCountOf = (
  tally: StationTally,
  counted: keyof TallyCounted,
): number =>
  counted === 'accepted' || counted === 'sentBack'
    ? tally.resolutions[counted]
    : tally[counted];

const countColumn = (
  label: string,
  counted: keyof TallyCounted,
): TallyColumn => ({
  id: counted,
  label,
  counted,
  render: (tally) => `${tallyCountOf(tally, counted)}`,
});

const TALLY_COLUMNS: readonly TallyColumn[] = [
  {
    id: 'runs',
    label: t('stations.stationInsights.runs'),
    render: (tally) => `${tally.runs}`,
  },
  countColumn(t('stations.stationInsights.failed'), 'failed'),
  countColumn(t('stations.stationInsights.stopped'), 'stopped'),
  countColumn(t('stations.stationInsights.checksPassed'), 'checksPassed'),
  countColumn(t('stations.stationInsights.checksFailed'), 'checksFailed'),
  {
    id: 'success',
    label: t('stations.stationInsights.success'),
    render: formatSuccess,
  },
  {
    id: 'cameBack',
    label: t('stations.stationInsights.cameBack'),
    render: (tally) => `${tally.stationOutcomes.cameBack}`,
  },
  countColumn(t('stations.stationInsights.accepted'), 'accepted'),
  countColumn(resolutionLabelOf('sent-back'), 'sentBack'),
  countColumn(t('stations.stationInsights.passedOn'), 'passed'),
  countColumn(t('stations.stationInsights.merged'), 'merged'),
  countColumn(t('stations.stationInsights.cancelled'), 'cancelled'),
  {
    id: 'cost',
    label: t('stations.stationInsights.cost'),
    render: (tally) => formatCost(tally.cost),
  },
  {
    id: 'median',
    label: t('stations.stationInsights.median'),
    render: (tally) => formatTallyDuration(tally.medianMs),
  },
  {
    id: 'p90',
    label: 'p90',
    render: (tally) => formatTallyDuration(tally.p90Ms),
  },
];

const columnOf = (id: TallyColumnId): TallyColumn => {
  const column = TALLY_COLUMNS.find((each) => each.id === id);

  if (!column) {
    throw new Error(`No tally column ${id}`);
  }

  return column;
};

export const countedColumnsOf = (counted: TallyCounted): TallyColumn[] =>
  TALLY_COLUMNS.filter((column) => !column.counted || counted[column.counted]);

const ACCEPTED_ONLY_WHERE_TASKS_FINISH = '–';

export const cellOf = (
  column: TallyColumn,
  tally: StationTally,
  ends: boolean,
): string =>
  column.counted === 'accepted' && !ends && tally.resolutions.accepted === 0
    ? ACCEPTED_ONLY_WHERE_TASKS_FINISH
    : column.render(tally);

export const SUMMARY_TITLE = t('stations.stationInsights.latestConfigRuns');

export const PREVIOUS_CONFIG = t('stations.stationInsights.previousConfig');

export const LIVE_CONFIG_UNRUN = t('stations.stationInsights.liveConfigUnrun');

export const onPreviousConfig = (
  outcomes: StationRunOutcomes | undefined,
): boolean => outcomes?.inForce?.live === false;

export const summaryTitleOf = (period: ActivityPeriod): string =>
  period === LIVE_CONFIG
    ? SUMMARY_TITLE
    : t('stations.stationInsights.runsInPeriod', {
        label: rangeOf(period).span,
      });

export const RECENT_RUNS_TITLE = t('stations.stationInsights.recentRuns');

type SummaryVisual = 'strip' | 'cost' | 'duration' | 'none';

export type SummaryColumn = TallyColumn & { readonly visual: SummaryVisual };

const summarized = (
  id: TallyColumnId,
  visual: SummaryVisual,
): SummaryColumn => ({
  ...columnOf(id),
  visual,
});

export const SUMMARY_COLUMNS: readonly SummaryColumn[] = [
  summarized('runs', 'strip'),
  summarized('cost', 'cost'),
  {
    ...summarized('median', 'duration'),
    label: t('stations.stationInsights.medianRun'),
  },
];

export const OUTCOMES_TITLE = t('stations.stationInsights.outcomes');

export type OutcomePart = {
  readonly key: 'accepted' | 'movedOn' | 'sentBack' | 'failed' | 'other';
  readonly label: string;
  readonly tone: OutcomeTone;
  readonly count: number;
  readonly share: number | null;
};

type OutcomeTally = Pick<StationTally, 'resolutions' | 'resolutionShares'>;

const OUTCOME_NOTE = t('stations.stationInsights.outcomesHint');

const OUTCOME_PARTS: readonly Omit<OutcomePart, 'count' | 'share'>[] = [
  { key: 'accepted', label: resolutionLabelOf('accepted'), tone: 'done' },
  { key: 'movedOn', label: resolutionLabelOf('moved-on'), tone: 'movedOn' },
  { key: 'sentBack', label: resolutionLabelOf('sent-back'), tone: 'sentBack' },
  { key: 'failed', label: resolutionLabelOf('failed'), tone: 'failed' },
  { key: 'other', label: resolutionLabelOf('other'), tone: 'quiet' },
];

const MID_LINE_NOTE = t('stations.stationInsights.outcomesMidLineHint');

type OutcomeLead = {
  readonly lead: OutcomePart['key'];
  readonly note: string;
};

export const outcomeLeadOf = (ends: boolean): OutcomeLead =>
  ends
    ? { lead: 'accepted', note: OUTCOME_NOTE }
    : {
        lead: 'movedOn',
        note: `${MID_LINE_NOTE} ${OUTCOME_NOTE}`,
      };

export const outcomePartsOf = ({
  resolutions,
  resolutionShares,
}: OutcomeTally): OutcomePart[] =>
  OUTCOME_PARTS.map((part) => ({
    ...part,
    count: resolutions[part.key],
    share: resolutionShares[part.key],
  }));

const newestLive = (
  groups: readonly FingerprintGroup[],
): readonly StationRunOutcome[] =>
  groups.find((group) => group.fingerprint !== null)?.runs ?? [];

export const liveRuns = (
  groups: readonly FingerprintGroup[],
): StationRunOutcome[] => [...newestLive(groups)].reverse();

export const recentRuns = (
  groups: readonly FingerprintGroup[],
  count: number,
): StationRunOutcome[] => newestLive(groups).slice(0, count);

export const hasRuns = (groups: readonly FingerprintGroup[]): boolean =>
  groups.some((group) => group.runs.length > 0);

export const neverRan = (outcomes: StationRunOutcomes | undefined): boolean =>
  outcomes !== undefined && !outcomes.inForce && !hasRuns(outcomes.groups);

export const RUN_ON_TASK = t('stations.stationInsights.runOnTask');

export const TASK_PULL_REQUESTS = t(
  'stations.stationInsights.taskPullRequests',
);

const OUTCOME_HEADINGS: readonly NestedHeading[] = [
  {
    label: t('stations.stationInsights.run'),
    indent: 'outer',
    size: 'minmax(12rem,3fr)',
  },
  {
    label: RUN_ON_TASK,
    tooltip: t('stations.stationInsights.runOnTaskTooltip'),
    size: SPREAD,
  },
  { label: t('stations.stationInsights.checks'), size: SPREAD },
  { label: t('stations.stationInsights.humanAction'), size: SPREAD },
  {
    label: TASK_PULL_REQUESTS,
    tooltip: t('stations.stationInsights.taskPullRequestsTooltip'),
    size: SPREAD,
  },
  {
    label: t('stations.stationInsights.duration'),
    numeric: true,
    size: SPREAD,
  },
  { label: t('stations.stationInsights.cost'), numeric: true, size: SPREAD },
  { label: t('stations.stationInsights.ended'), numeric: true, size: SPREAD },
];

export const RECENT_RUN_HEADINGS: readonly NestedHeading[] = [
  {
    label: t('stations.stationInsights.run'),
    indent: 'edge',
    size: 'minmax(10rem,2fr)',
  },
  ...OUTCOME_HEADINGS.slice(1),
];

export type ConfigFingerprint = {
  readonly fingerprint: string;
  readonly since: string | null;
  readonly pullRequest: string | null;
};

export const configFingerprint = (
  groups: readonly FingerprintGroup[],
): ConfigFingerprint | null => {
  const versioned = groups.filter(
    (group): group is FingerprintGroup & { fingerprint: string } =>
      group.fingerprint !== null,
  );
  const current = versioned.at(0);

  return current !== undefined
    ? {
        fingerprint: current.fingerprint.slice(0, 8),
        since: current.firstDay,
        pullRequest: current.pullRequest?.url ?? null,
      }
    : null;
};

export const TYPICAL_COUNTED: TallyCounted = {
  failed: true,
  stopped: true,
  checksPassed: true,
  checksFailed: true,
  accepted: true,
  sentBack: true,
  passed: true,
  merged: true,
  cancelled: false,
};

const IN_THE_STATION_VIEW: ReadonlySet<TallyColumnId> = new Set([
  'stopped',
  'checksPassed',
  'checksFailed',
  'passed',
  'p90',
]);

export const stationTableColumns = (counted: TallyCounted): TallyColumn[] =>
  countedColumnsOf(counted).filter(
    (column) => !IN_THE_STATION_VIEW.has(column.id),
  );

export const stationTableHeadings = (
  counted: TallyCounted,
): NestedHeading[] => [
  {
    label: t('stations.stationInsights.station'),
    indent: 'edge',
    size: 'minmax(10rem,2fr)',
  },
  { label: t('stations.stationInsights.runsPerDay'), size: 'max-content' },
  ...stationTableColumns(counted).map((column) => ({
    label: column.label,
    numeric: true,
    size: SPREAD,
  })),
];
