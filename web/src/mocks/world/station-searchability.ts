import type {
  CalibrationPlanResponseDto,
  NotSearchableResponseDto,
  StationSearchabilityResponseDto,
} from '@/lib/api';
import { perWorld } from '@/mocks/world';

const OFF_LIVE: NotSearchableResponseDto = {
  kind: 'replay-off-live',
  reason: 'Replay results differ from live runs.',
  todo: 'Replays succeed on 55% of tasks. Minimum: 70%. Two replays of a task disagree on 30% of tasks. Maximum: 20%. Check why replays fail when live runs passed. Fix the cause and recalibrate.',
  blocking: true,
  severity: 'warning',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const SEARCHES_OFF: NotSearchableResponseDto = {
  kind: 'searches-off',
  reason: 'Searches are off for this station.',
  todo: 'Turn on search for this line or station to compare configurations.',
  blocking: true,
  severity: 'info',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const TOO_FEW: NotSearchableResponseDto = {
  kind: 'replay-uncalibrated',
  reason: 'Too few tasks were replayed twice to calibrate.',
  todo: 'Tasks replayed twice: 3 of 8 needed. Calibrate the station or raise the ceiling in the line’s replay_check block.',
  blocking: true,
  severity: 'warning',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const NO_JUDGE: NotSearchableResponseDto = {
  kind: 'no-judge',
  reason: 'The station has no judge.',
  todo: 'Searches can only compare replays with the accepted change. Add a judge block that defines what a successful run should do.',
  blocking: false,
  severity: 'info',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const NO_ACCEPTED_RUNS: NotSearchableResponseDto = {
  kind: 'no-runs-to-replay',
  reason: 'No accepted runs to replay.',
  todo: 'Review the work at this station. Only accepted tasks are eligible for replay.',
  blocking: true,
  severity: 'info',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const NO_REPLAYABLE_RUNS: NotSearchableResponseDto = {
  kind: 'no-runs-to-replay',
  reason: 'No runs at this station qualify for replay.',
  todo: '184 of 187 runs: the line no longer has repository spotlight. 2 runs: it went on with a person’s answer, which a replay cannot give. 1 run: it never reported a starting point.',
  blocking: true,
  severity: 'warning',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const TOO_FEW_MERGED: NotSearchableResponseDto = {
  kind: 'replay-uncalibrated',
  reason: 'The replay set has too few merged or accepted tasks to calibrate.',
  todo: '0 of 10 tasks needed. Please merge or accept 10 more tasks at this station, and the next search calibrates it.',
  blocking: true,
  severity: 'warning',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const seed = (): Record<string, readonly NotSearchableResponseDto[]> => ({
  station_triage: [OFF_LIVE, NO_JUDGE],
  station_spec: [SEARCHES_OFF, TOO_FEW, NO_JUDGE],
  station_review: [NO_JUDGE],
});

type Paused = NonNullable<StationSearchabilityResponseDto['paused']>;

// A calibration that reads more tasks for the station's searches, paused at its ceiling.
export const PAUSED_FOR_SEARCHES: Paused = {
  replayId: 'replay_calibration_paused',
  kind: 'ceiling',
  needed: { amount: 19, currency: 'USD' },
  note: 'Paused: raise its ceiling to $19.00.',
  todo: 'Searches at this station wait until this calibration finishes or someone stops it. It resumes once the replay_check ceiling is raised.',
  raise: {
    ceiling: 'replay_check',
    to: { amount: 19, currency: 'USD' },
    proposed: null,
    failed: null,
  },
};

const paused = perWorld((): Record<string, Paused> => ({}));

export const pauseCalibrationAt = (stationId: string): void => {
  paused()[stationId] = PAUSED_FOR_SEARCHES;
};

const reasons = perWorld((kind) => (kind === 'empty' ? {} : seed()));

export const stationSearchabilityOf = (
  stationId: string,
): StationSearchabilityResponseDto => {
  const held = reasons()[stationId] ?? [];

  return {
    stationId,
    searchable: !held.some((each) => each.blocking),
    calibration: held.some((each) => each.kind === 'replay-uncalibrated')
      ? 'too-few'
      : held.includes(OFF_LIVE)
        ? 'off-live'
        : 'tracks-live',
    reasons: held.includes(SEARCHES_OFF) ? [SEARCHES_OFF] : [...held],
    caveat: null,
    sentBackLack: null,
    raise: null,
    judgeWait: null,
    paused: paused()[stationId] ?? null,
    judge: {
      judgedBy: 'claude-opus-5-5 (high) on profile careful',
      heldBecause: null,
    },
  };
};

export const awaitAcceptedRunsAt = (stationId: string): void => {
  const held = reasons()[stationId] ?? [];
  if (!held.includes(NO_ACCEPTED_RUNS)) {
    reasons()[stationId] = [...held, NO_ACCEPTED_RUNS];
  }
};

export const holdReplaysAt = (stationId: string): void => {
  reasons()[stationId] = [NO_REPLAYABLE_RUNS, TOO_FEW_MERGED];
};

export const calibrationPlanOf = (
  stationId: string,
): CalibrationPlanResponseDto => ({
  stationId,
  tasks: 24,
  repeats: 2,
  runs: 48,
  expected: { amount: 13.44, currency: 'USD' },
  perRun: null,
  paidRuns: null,
  judging: { amount: 14.4, currency: 'USD' },
  ceiling: { amount: 16, currency: 'USD' },
  needed: null,
  resumes: null,
  refusal: null,
  raise: null,
  judge: {
    judgedBy: 'claude-opus-5-5 (high) on profile careful',
    heldBecause: null,
  },
});
