import type {
  EndedCalibrationResponseDto,
  RunningCalibrationResponseDto,
  RunningReplayCheckResponseDto,
  StationRunningSearchResponseDto,
  StationRunningReplaysResponseDto,
} from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import type { NamedHarness } from '@/lib/harness-name';
import { spentIn } from '@/lib/inbox';
import type { LineMaintenance, Pattern } from '@/lib/maintenance';
import { waitWordsOf } from '@/lib/run';
import {
  offlineWordsOf,
  pausedWordsOf,
  quietHostsOf,
  type WaitingWork,
} from '@/lib/run-waiting';

export type StationRunningReplays = StationRunningReplaysResponseDto;

export type RunningSearch = StationRunningSearchResponseDto;

export type RunningCheck = RunningReplayCheckResponseDto;

export type RunningCalibration = RunningCalibrationResponseDto;

export type EndedCalibration = EndedCalibrationResponseDto;

export const OPEN_WORK_LABEL = 'Open at this station';

const OPEN_STATES: readonly Pattern['state'][] = [
  'surfaced',
  'filed',
  'fixing',
];

export const openPatternsAt = (
  line: LineMaintenance,
  stationId: string,
): readonly Pattern[] =>
  line.patterns.filter(
    (each) =>
      OPEN_STATES.includes(each.state) && each.stationIds.includes(stationId),
  );

export type OpenWork =
  | { readonly kind: 'search'; readonly search: RunningSearch }
  | { readonly kind: 'calibration'; readonly calibration: RunningCalibration }
  | { readonly kind: 'check'; readonly check: RunningCheck }
  | { readonly kind: 'pattern'; readonly pattern: Pattern };

const patternsIn = (
  patterns: readonly Pattern[],
  state: Pattern['state'],
): OpenWork[] =>
  patterns
    .filter((pattern) => pattern.state === state)
    .map((pattern) => ({ kind: 'pattern', pattern }));

export const openWorkAt = (
  maintenance: LineMaintenance | undefined,
  running: StationRunningReplays | undefined,
  stationId: string,
): readonly OpenWork[] => {
  const patterns = maintenance ? openPatternsAt(maintenance, stationId) : [];
  const search = running?.search ?? null;
  const calibration = running?.calibration ?? null;

  return [
    ...patternsIn(patterns, 'surfaced'),
    ...(search === null ? [] : [{ kind: 'search', search } as const]),
    ...(calibration === null
      ? []
      : [{ kind: 'calibration', calibration } as const]),
    ...(running?.checks ?? []).map(
      (check) => ({ kind: 'check', check }) as const,
    ),
    ...patternsIn(patterns, 'filed'),
    ...patternsIn(patterns, 'fixing'),
  ];
};

const SHOWN = 5;

const FEWEST_HIDDEN = 2;

export const capsOpenWork = (work: readonly OpenWork[]): boolean =>
  work.length >= SHOWN + FEWEST_HIDDEN;

export const shownOpenWork = (
  work: readonly OpenWork[],
  all: boolean,
): readonly OpenWork[] =>
  all || !capsOpenWork(work) ? work : work.slice(0, SHOWN);

const startedOf = (at: string): string =>
  formatDate(new Date(at), {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const SEARCH_STEPS: Record<RunningSearch['state'], string> = {
  seeding: 'replaying the live config',
  searching: 'replaying candidates',
  'holding-out': 'checking the best candidate on held-out tasks',
  waiting: 'waiting for new failing runs to prove its candidate on',
  finished: 'finished',
  stopped: 'stopped',
};

export const searchTitleOf = (search: RunningSearch): string => {
  const testing =
    search.trigger === 'request' && search.requested.length > 0
      ? search.requested.join(', ')
      : null;

  if (search.askedFor.length === 0) {
    return testing === null
      ? 'Searching for a better config'
      : `Testing ${testing}`;
  }

  const fixing = `Searching for a fix: ${search.askedFor.join('; ')}`;

  return testing === null ? fixing : `${fixing}, and testing ${testing}`;
};

const moneyOf = (money: { amount: number; currency: string }): string =>
  spentIn(money.amount, money.currency);

const spentOf = (running: {
  spent: { amount: number; currency: string };
  ceiling: { amount: number; currency: string };
}): string => `${moneyOf(running.spent)} of ${moneyOf(running.ceiling)} spent`;

const stepOf = (search: RunningSearch): string =>
  search.calibrating ? 'calibrating the station' : SEARCH_STEPS[search.state];

// Where a running search is and what it spent so far, judging included.
export const searchDetailOf = (search: RunningSearch): string =>
  `Started ${startedOf(search.startedAt)}, ${stepOf(search)}, ${spentOf(search)}`;

// What a running search is doing and what it spent so far, for the pattern it searches for.
export const searchProgressOf = (search: RunningSearch): string => {
  const step = stepOf(search);

  return `${step.charAt(0).toUpperCase()}${step.slice(1)}, ${spentOf(search)}`;
};

const RUNG_TEXT: Record<RunningSearch['ladder'][number]['state'], string> = {
  passed: 'passed',
  failed: "didn't pass",
  skipped: 'not needed',
  replaying: 'replaying',
  unproposed: 'not tried yet',
};

// The cheaper models a cost search tries one at a time, and how each went, in one sentence; null for any other search.
export const searchLadderOf = (search: RunningSearch): string | null =>
  search.ladder.length === 0
    ? null
    : `Trying cheaper models, cheapest first: ${search.ladder.map((each) => `${each.model} ${RUNG_TEXT[each.state]}`).join(', ')}.`;

const CALIBRATION_TITLE = 'Calibrating the station';

// A paused calibration keeps its runs until its budget allows the rest and no search holds the station; the station's searchability says which it waits for.
export const calibrationTitleOf = (calibration: RunningCalibration): string =>
  calibration.pausedAt === null ? CALIBRATION_TITLE : 'Calibration paused';

export const calibrationDetailOf = (calibration: RunningCalibration): string =>
  `Started ${startedOf(calibration.startedAt)}, ${spentOf(calibration)}`;

const WAITING_WORK: Record<
  NonNullable<RunningCalibration['waiting']>['work'],
  WaitingWork
> = {
  judging: 'judging run',
  replay: 'replay run',
};

// Why a calibration's queued runs cannot start; null while its work goes on or waits its turn.
export const calibrationWaitOf = (
  { waiting }: RunningCalibration,
  harnesses?: readonly NamedHarness[],
): string | null => {
  if (!waiting) {
    return null;
  }

  const what = WAITING_WORK[waiting.work];
  const quiet = quietHostsOf(waiting);

  if (quiet) {
    return offlineWordsOf(quiet, what);
  }

  const paused = pausedWordsOf(waiting);

  if (paused !== null) {
    return `${paused} No ${what} starts while it is paused.`;
  }

  const words = waitWordsOf(waiting, what, harnesses);

  return words === null
    ? null
    : `Waiting since ${startedOf(waiting.since)}. ${words}`;
};

const LAST_CALIBRATION_TITLE = 'Calibrated the station';

// How the station's last calibration ended, in one sentence: with a reading, or short of one and why (R11-P3-16).
export const endedCalibrationTitleOf = (
  calibration: EndedCalibration,
): string => {
  const { rates } = calibration;

  switch (calibration.outcome) {
    case 'read':
      return LAST_CALIBRATION_TITLE;
    case 'ceiling':
      return `Calibration stopped at its ${moneyOf(calibration.ceiling)} limit with no reading`;
    case 'mispriced':
      return rates === null
        ? 'Calibration stopped with no reading: runs cost more than planned'
        : `Calibration stopped with no reading: runs cost ${moneyOf(rates.measured)}, not ${moneyOf(rates.planned)}`;
    case 'judge-changed':
      return "Calibration stopped: the team's judge changed";
    case 'unread':
      return 'Calibration ended with no reading';
  }
};

// What the station's last calibration cost, judging included, once it ended.
export const endedCalibrationDetailOf = (
  calibration: EndedCalibration,
): string => `Ended ${startedOf(calibration.endedAt)}, ${spentOf(calibration)}`;

export const checkTitleOf = (check: RunningCheck): string => {
  if (check.pullRequest !== null) {
    return `Replay check of pull request #${check.pullRequest}`;
  }

  return check.commit === null
    ? 'Replay check of a planned change'
    : `Replay check of commit ${check.commit.slice(0, 7)}`;
};

export const checkDetailOf = (check: RunningCheck): string =>
  `Started ${startedOf(check.startedAt)}, replaying`;

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

// What a search set out to replay and is expected to cost, judging included, so a person sees what repeats and candidates multiply.
export const searchPlanOf = (search: RunningSearch): string => {
  const { plan } = search;
  const tasks =
    plan.patternTasks > 0
      ? `${counted(plan.patternTasks, 'pattern task', 'pattern tasks')} and ${plan.otherTasks} others`
      : counted(plan.otherTasks, 'task', 'tasks');

  const judging =
    plan.judging === null
      ? ', judging not priced yet'
      : `, plus ${moneyOf(plan.judging)} to judge`;

  return `Plan: ${tasks}, ${counted(plan.repeats, 'repeat', 'repeats')}, up to ${counted(plan.candidates, 'candidate', 'candidates')}: ${plan.runs} runs, about ${moneyOf(plan.expected)}${judging}`;
};

// Whether a pattern search's seed shows the pattern on the pattern's own tasks, which it must before any candidate runs.
export const searchPatternOf = (search: RunningSearch): string | null => {
  const { pattern } = search;

  if (pattern === null) {
    return null;
  }

  const found = pattern.reproduction;

  if (found === null) {
    return pattern.proof === 'canary'
      ? 'A replay can’t show this pattern, so one change goes to a canary.'
      : 'Checking that the live config shows the pattern on its tasks.';
  }

  const others =
    found.otherScored > 0
      ? `, and ${found.otherShown} of ${found.otherScored} on the others`
      : '';

  return `The live config showed the pattern in ${found.shown} of ${found.scored} replays of its tasks${others}.`;
};

// What a replay check replays and the most it may spend, its own baseline included.
export const checkPlanOf = (check: RunningCheck): string | null => {
  const { plan } = check;

  if (plan === null) {
    return null;
  }

  const baseline =
    plan.baselineRepeats === null
      ? ''
      : `, live config ${counted(plan.baselineRepeats, 'time', 'times')}`;

  const tasks =
    plan.patternTasks > 0
      ? `${counted(plan.patternTasks, 'pattern task', 'pattern tasks')} and ${plan.tasks - plan.patternTasks} others`
      : counted(plan.tasks, 'task', 'tasks');

  return `Plan: ${tasks}, ${counted(plan.repeats, 'repeat', 'repeats')}${baseline}, up to ${moneyOf(plan.ceiling)}`;
};

export const notKnownHealthy = (
  maintenance: LineMaintenance | undefined,
  running: StationRunningReplays | undefined,
  stationId: string,
): boolean =>
  maintenance === undefined ||
  running === undefined ||
  openPatternsAt(maintenance, stationId).length > 0 ||
  running.search !== null ||
  running.checks.length > 0;
