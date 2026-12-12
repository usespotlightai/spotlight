import type {
  FingerprintGroupResponseDto,
  MoneyResponseDto,
  RunTallyResponseDto,
  StationInsightsResponseDto,
  StationRunOutcomeResponseDto,
  TallyCountedResponseDto,
} from '@/lib/api';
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
  completed: 'Completed',
  failed: 'Failed',
  stopped: 'Stopped',
  exhausted: 'Exhausted',
  cancelled: 'Cancelled',
  superseded: 'Superseded',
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
  passed: 'Checks passed',
  failed: 'Checks failed',
  skipped: 'Checks skipped',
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
  open: 'Open',
  merged: 'All merged',
  closed: 'Not all merged',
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

export type TallyColumn = {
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
  label,
  counted,
  render: (tally) => `${tallyCountOf(tally, counted)}`,
});

const TALLY_COLUMNS: readonly TallyColumn[] = [
  { label: 'Runs', render: (tally) => `${tally.runs}` },
  countColumn('Failed', 'failed'),
  countColumn('Stopped', 'stopped'),
  countColumn('Checks passed', 'checksPassed'),
  countColumn('Checks failed', 'checksFailed'),
  { label: 'Success', render: formatSuccess },
  {
    label: 'Work came back',
    render: (tally) => `${tally.stationOutcomes.cameBack}`,
  },
  countColumn('Accepted', 'accepted'),
  countColumn(resolutionLabelOf('sent-back'), 'sentBack'),
  countColumn('Passed on', 'passed'),
  countColumn('Merged', 'merged'),
  countColumn('Cancelled', 'cancelled'),
  { label: 'Cost', render: (tally) => formatCost(tally.cost) },
  { label: 'Median', render: (tally) => formatTallyDuration(tally.medianMs) },
  { label: 'p90', render: (tally) => formatTallyDuration(tally.p90Ms) },
];

const columnNamed = (label: string): TallyColumn => {
  const column = TALLY_COLUMNS.find((each) => each.label === label);

  if (!column) {
    throw new Error(`No tally column ${label}`);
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

export const SUMMARY_TITLE = 'Latest runs on this config';

export const PREVIOUS_CONFIG = 'Previous config';

export const LIVE_CONFIG_UNRUN = 'The live config has no runs yet.';

export const onPreviousConfig = (
  outcomes: StationRunOutcomes | undefined,
): boolean => outcomes?.inForce?.live === false;

export const summaryTitleOf = (period: ActivityPeriod): string =>
  period === LIVE_CONFIG
    ? SUMMARY_TITLE
    : `Runs in the ${rangeOf(period).label.toLowerCase()}`;

export const RECENT_RUNS_TITLE = 'Recent runs';

type SummaryVisual = 'strip' | 'cost' | 'duration' | 'none';

export type SummaryColumn = TallyColumn & { readonly visual: SummaryVisual };

const summarized = (label: string, visual: SummaryVisual): SummaryColumn => ({
  ...columnNamed(label),
  visual,
});

export const SUMMARY_COLUMNS: readonly SummaryColumn[] = [
  summarized('Runs', 'strip'),
  summarized('Cost', 'cost'),
  { ...summarized('Median', 'duration'), label: 'Median run' },
];

export const OUTCOMES_TITLE = 'Outcomes';

export type OutcomePart = {
  readonly key: 'accepted' | 'movedOn' | 'sentBack' | 'failed' | 'other';
  readonly label: string;
  readonly tone: OutcomeTone;
  readonly count: number;
  readonly share: number | null;
};

type OutcomeTally = Pick<StationTally, 'resolutions' | 'resolutionShares'>;

const OUTCOME_NOTE =
  'The deciding action is the first start, park, accept, send back, or hold that ended with the reason The line got it wrong, credited to the run. Accepted: the deciding action is an accept and the run completed or stopped, or the deciding action is none of accept, send back and a hold that ended with the reason The line got it wrong, the task was neither passed to another station nor started, and its pull request merged after the run, the station’s last completed run on the task. Moved on: the run completed, then the task went to another station or a person started it. Sent back: the deciding action is a send back, or a hold that ended with the reason The line got it wrong. Failed: the run failed and its deciding action is not a send back or such a hold. Other: anything else, for example a run that stopped, ran out, was replaced by a later run, was parked and had no merge, or that nobody has acted on yet.';

const OUTCOME_PARTS: readonly Omit<OutcomePart, 'count' | 'share'>[] = [
  { key: 'accepted', label: resolutionLabelOf('accepted'), tone: 'done' },
  { key: 'movedOn', label: resolutionLabelOf('moved-on'), tone: 'movedOn' },
  { key: 'sentBack', label: resolutionLabelOf('sent-back'), tone: 'sentBack' },
  { key: 'failed', label: resolutionLabelOf('failed'), tone: 'failed' },
  { key: 'other', label: resolutionLabelOf('other'), tone: 'quiet' },
];

const MID_LINE_NOTE =
  'This station is before the end of its line. Its runs pass tasks on, and a run is accepted where its task finishes, so the tile shows the share of runs that moved on. Merged counts its tasks whose pull requests merged later.';

type OutcomeLead = {
  readonly lead: OutcomePart['key'];
  readonly label: string;
  readonly note: string;
};

export const outcomeLeadOf = (ends: boolean): OutcomeLead =>
  ends
    ? { lead: 'accepted', label: 'accepted', note: OUTCOME_NOTE }
    : {
        lead: 'movedOn',
        label: 'moved on',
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

export const RUN_ON_TASK = 'Run on task';

export const TASK_PULL_REQUESTS = 'Task’s pull requests';

const OUTCOME_HEADINGS: readonly NestedHeading[] = [
  { label: 'Run', indent: 'outer', size: 'minmax(12rem,3fr)' },
  {
    label: RUN_ON_TASK,
    tooltip:
      'Which run of the task at this station this is. 1 is the first run of the task here.',
    size: SPREAD,
  },
  { label: 'Checks', size: SPREAD },
  { label: 'Human action', size: SPREAD },
  {
    label: TASK_PULL_REQUESTS,
    tooltip:
      'What became of the pull requests of the task. They can come from a different station. A dash shows that the task has no pull request.',
    size: SPREAD,
  },
  { label: 'Duration', numeric: true, size: SPREAD },
  { label: 'Cost', numeric: true, size: SPREAD },
  { label: 'Ended', numeric: true, size: SPREAD },
];

export const RECENT_RUN_HEADINGS: readonly NestedHeading[] = [
  { label: 'Run', indent: 'edge', size: 'minmax(10rem,2fr)' },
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

const IN_THE_STATION_VIEW = new Set([
  'Stopped',
  'Checks passed',
  'Checks failed',
  'Passed on',
  'p90',
]);

export const stationTableColumns = (counted: TallyCounted): TallyColumn[] =>
  countedColumnsOf(counted).filter(
    (column) => !IN_THE_STATION_VIEW.has(column.label),
  );

export const stationTableHeadings = (
  counted: TallyCounted,
): NestedHeading[] => [
  { label: 'Station', indent: 'edge', size: 'minmax(10rem,2fr)' },
  { label: 'Runs per day', size: 'max-content' },
  ...stationTableColumns(counted).map((column) => ({
    label: column.label,
    numeric: true,
    size: SPREAD,
  })),
];
