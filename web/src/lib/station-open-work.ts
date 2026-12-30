import type {
  EndedCalibrationResponseDto,
  RunningCalibrationResponseDto,
  RunningReplayCheckResponseDto,
  StationOracleResponseDto,
  StationRunningSearchResponseDto,
  StationRunningReplaysResponseDto,
} from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import type { NamedHarness } from '@/lib/harness-name';
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';
import type { LineMaintenance, Pattern } from '@/lib/maintenance';
import { answerReadingOf, formatGain } from '@/lib/replay-words';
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

export const OPEN_WORK_LABEL = t('stations.stationOpenWork.label');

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
  seeding: t('stations.stationOpenWork.step.seeding'),
  searching: t('stations.stationOpenWork.step.searching'),
  'holding-out': t('stations.stationOpenWork.step.holdingOut'),
  waiting: t('stations.stationOpenWork.step.waiting'),
  finished: t('stations.stationOpenWork.step.finished'),
  stopped: t('stations.stationOpenWork.step.stopped'),
};

export const searchTitleOf = (search: RunningSearch): string => {
  const testing =
    search.trigger === 'request' && search.requested.length > 0
      ? search.requested.join(', ')
      : null;

  if (search.askedFor.length === 0) {
    return testing === null
      ? t('stations.stationOpenWork.betterConfigSearch')
      : t('stations.stationOpenWork.testing', { testing });
  }

  const wanted = search.askedFor.join('; ');

  return testing === null
    ? t('stations.stationOpenWork.fixSearch', { wanted })
    : t('stations.stationOpenWork.fixSearchAndTesting', {
        wanted,
        testing,
      });
};

const moneyOf = (money: { amount: number; currency: string }): string =>
  spentIn(money.amount, money.currency);

const spentOf = (running: {
  spent: { amount: number; currency: string };
  ceiling: { amount: number; currency: string };
}): string =>
  t('stations.stationOpenWork.spentOfCeiling', {
    spent: moneyOf(running.spent),
    ceiling: moneyOf(running.ceiling),
  });

const stepOf = (search: RunningSearch): string =>
  search.calibrating
    ? t('stations.stationOpenWork.step.calibrating')
    : SEARCH_STEPS[search.state];

// Where a running search is and what it spent so far, judging included.
export const searchDetailOf = (search: RunningSearch): string =>
  t('stations.stationOpenWork.searchDetail', {
    startedAt: startedOf(search.startedAt),
    step: stepOf(search),
    spent: spentOf(search),
  });

// What a running search is doing and what it spent so far, for the pattern it searches for.
export const searchProgressOf = (search: RunningSearch): string => {
  const step = stepOf(search);

  return t('stations.stationOpenWork.searchProgress', {
    step: `${step.charAt(0).toUpperCase()}${step.slice(1)}`,
    spent: spentOf(search),
  });
};

const rungOf = ({ model, state }: RunningSearch['ladder'][number]): string => {
  switch (state) {
    case 'passed':
      return t('stations.stationOpenWork.model.passed', { model });
    case 'failed':
      return t('stations.stationOpenWork.model.failed', { model });
    case 'skipped':
      return t('stations.stationOpenWork.model.skipped', { model });
    case 'replaying':
      return t('stations.stationOpenWork.model.replaying', { model });
    case 'unproposed':
      return t('stations.stationOpenWork.model.unproposed', { model });
  }
};

// The cheaper models a cost search tries one at a time, and how each went, in one sentence; null for any other search.
export const searchLadderOf = (search: RunningSearch): string | null =>
  search.ladder.length === 0
    ? null
    : t('stations.stationOpenWork.cheaperModels', {
        models: search.ladder.map(rungOf).join(', '),
      });

const CALIBRATION_TITLE = t('stations.stationOpenWork.calibrating');

// A calibration paused at its ceiling keeps its runs until its budget allows the rest.
export const calibrationTitleOf = (calibration: RunningCalibration): string =>
  calibration.pausedAt === null
    ? CALIBRATION_TITLE
    : t('stations.stationOpenWork.calibrationPaused');

export const calibrationDetailOf = (calibration: RunningCalibration): string =>
  t('stations.stationOpenWork.startedAndSpent', {
    startedAt: startedOf(calibration.startedAt),
    spent: spentOf(calibration),
  });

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
    return waiting.work === 'judging'
      ? t('stations.stationOpenWork.judgingPaused', { paused })
      : t('stations.stationOpenWork.replayPaused', { paused });
  }

  const words = waitWordsOf(waiting, what, harnesses);

  return words === null
    ? null
    : t('stations.stationOpenWork.waitingSince', {
        since: startedOf(waiting.since),
        words,
      });
};

// Since when a calibration waits for a platform pool that is off, for the row that says beside it who turns the pool on; null while it waits for nothing or for something else.
export const calibrationWaitsForPoolOf = ({
  waiting,
}: RunningCalibration): string | null =>
  waiting?.reason === 'platform-pool-disabled'
    ? t('stations.stationOpenWork.waitingSinceOnly', {
        since: startedOf(waiting.since),
      })
    : null;

const LAST_CALIBRATION_TITLE = t(
  'stations.stationOpenWork.calibrationEnding.read',
);

// How the station's last calibration ended, in one sentence: with a reading, or short of one and why (R11-P3-16).
export const endedCalibrationTitleOf = (
  calibration: EndedCalibration,
): string => {
  const { rates } = calibration;

  switch (calibration.outcome) {
    case 'read':
      return LAST_CALIBRATION_TITLE;
    case 'ceiling':
      return t('stations.stationOpenWork.calibrationEnding.ceiling', {
        ceiling: moneyOf(calibration.ceiling),
      });
    case 'mispriced':
      return rates === null
        ? t('stations.stationOpenWork.calibrationEnding.mispriced')
        : t('stations.stationOpenWork.calibrationEnding.mispricedWithRates', {
            measured: moneyOf(rates.measured),
            planned: moneyOf(rates.planned),
          });
    case 'judge-changed':
      return t('stations.stationOpenWork.calibrationEnding.judgeChanged');
    case 'unread':
      return t('stations.stationOpenWork.calibrationEnding.unread');
  }
};

// What the station's last calibration cost, judging included, once it ended.
export const endedCalibrationDetailOf = (
  calibration: EndedCalibration,
): string =>
  t('stations.stationOpenWork.endedAndSpent', {
    endedAt: startedOf(calibration.endedAt),
    spent: spentOf(calibration),
  });

// The replay after a calibration that hands the live config each run's answer: what it found, or that it still runs.
export const answerReplayTitleOf = (
  oracle: StationOracleResponseDto,
): string => {
  const reading = answerReadingOf(oracle);

  if (reading === null) {
    return t('stations.replayWords.answerMeasureError');
  }

  if (oracle.withAnswer === null || oracle.gain === null) {
    return reading.text;
  }

  if (oracle.roomToImprove === null) {
    return t('stations.stationOpenWork.roomUnknown');
  }

  const gain = formatGain(oracle.gain);

  return oracle.roomToImprove
    ? t('stations.stationOpenWork.roomLarge', { gain })
    : t('stations.stationOpenWork.roomSmall', { gain });
};

// What it spent, judging included, beside what the calibration did.
export const answerReplayDetailOf = (
  oracle: StationOracleResponseDto,
): string =>
  oracle.endedAt === null
    ? t('stations.stationOpenWork.startedAndSpent', {
        startedAt: startedOf(oracle.startedAt),
        spent: spentOf(oracle),
      })
    : t('stations.stationOpenWork.endedAndSpent', {
        endedAt: startedOf(oracle.endedAt),
        spent: spentOf(oracle),
      });

export const answerReplayNoteOf = (oracle: StationOracleResponseDto): string =>
  answerReadingOf(oracle)?.note ??
  t('stations.stationOpenWork.answerNotCompared');

export const checkTitleOf = (check: RunningCheck): string => {
  if (check.pullRequest !== null) {
    return t('stations.stationOpenWork.checkOfPullRequest', {
      pullRequest: check.pullRequest,
    });
  }

  return check.commit === null
    ? t('stations.stationOpenWork.checkOfPlannedChange')
    : t('stations.stationOpenWork.checkOfCommit', {
        commit: check.commit.slice(0, 7),
      });
};

export const checkDetailOf = (check: RunningCheck): string =>
  t('stations.stationOpenWork.checkDetail', {
    startedAt: startedOf(check.startedAt),
  });

const plannedTasks = (patternTasks: number, others: number): string =>
  patternTasks > 0
    ? t('stations.stationOpenWork.patternTasksAndOthers', {
        count: patternTasks,
        others,
      })
    : t('stations.stationOpenWork.taskCount', { count: others });

const plannedRepeats = (count: number): string =>
  t('stations.stationOpenWork.repeatCount', { count });

// What a search set out to replay and is expected to cost, judging included, so a person sees what repeats and candidates multiply.
export const searchPlanOf = (search: RunningSearch): string => {
  const { plan } = search;
  const planned = {
    tasks: plannedTasks(plan.patternTasks, plan.otherTasks),
    repeats: plannedRepeats(plan.repeats),
    candidates: t('stations.stationOpenWork.candidateCount', {
      count: plan.candidates,
    }),
    count: plan.runs,
    expected: moneyOf(plan.expected),
  };

  return plan.judging === null
    ? t('stations.stationOpenWork.searchPlanWithoutJudging', planned)
    : t('stations.stationOpenWork.searchPlan', {
        ...planned,
        judging: moneyOf(plan.judging),
      });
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
      ? t('stations.stationOpenWork.patternNeedsCanary')
      : t('stations.stationOpenWork.patternBeingChecked');
  }

  const shown = { shown: found.shown, count: found.scored };

  return found.otherScored > 0
    ? t('stations.stationOpenWork.patternShownWithOthers', {
        ...shown,
        otherShown: found.otherShown,
        otherScored: found.otherScored,
      })
    : t('stations.stationOpenWork.patternShown', shown);
};

// What a replay check replays and the most it may spend, its own baseline included.
export const checkPlanOf = (check: RunningCheck): string | null => {
  const { plan } = check;

  if (plan === null) {
    return null;
  }

  const planned = {
    tasks: plannedTasks(plan.patternTasks, plan.tasks - plan.patternTasks),
    repeats: plannedRepeats(plan.repeats),
    ceiling: moneyOf(plan.ceiling),
  };

  return plan.baselineRepeats === null
    ? t('stations.stationOpenWork.checkPlan', planned)
    : t('stations.stationOpenWork.checkPlanWithBaseline', {
        ...planned,
        count: plan.baselineRepeats,
      });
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
