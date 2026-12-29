import type {
  RunningCalibrationResponseDto,
  StationRunningReplaysResponseDto,
} from '@/lib/api';
import { hoursAgo } from '@/mocks/clock';
import { perWorld } from '@/mocks/world';

const NOTHING: StationRunningReplaysResponseDto = {
  search: null,
  calibration: null,
  lastCalibration: null,
  checks: [],
};

// A pattern search at Implementation, and a replay check of a pull request there.
const seed = (): Record<string, StationRunningReplaysResponseDto> => ({
  station_implementation: {
    search: {
      searchId: 'search_haiku',
      trigger: 'request',
      state: 'seeding',
      calibrating: false,
      startedAt: hoursAgo(1),
      requested: ['back-to-haiku-low'],
      askedFor: [],
      spent: { amount: 3.44, currency: 'USD' },
      ceiling: { amount: 10, currency: 'USD' },
      plan: {
        patternTasks: 4,
        otherTasks: 10,
        heldOutTasks: 4,
        repeats: 2,
        seedRepeats: 3,
        candidates: 4,
        runs: 138,
        expected: { amount: 6.9, currency: 'USD' },
        judging: { amount: 4.6, currency: 'USD' },
      },
      pattern: {
        proof: 'replay',
        reproduction: {
          tasks: 4,
          shown: 6,
          scored: 8,
          otherShown: 1,
          otherScored: 20,
        },
        failureKind: 'task-bound',
      },
      ladder: [],
    },
    calibration: null,
    lastCalibration: {
      replayId: 'replay_calibration',
      endedAt: hoursAgo(26),
      spent: { amount: 9.16, currency: 'USD' },
      ceiling: { amount: 21, currency: 'USD' },
      outcome: 'read',
      rates: null,
    },
    checks: [
      {
        checkId: 'check_prompt',
        pullRequest: 214,
        commit: null,
        startedAt: hoursAgo(0.5),
        plan: {
          tasks: 14,
          patternTasks: 4,
          repeats: 1,
          baselineRepeats: 3,
          ceiling: { amount: 10, currency: 'USD' },
        },
      },
    ],
  },
});

const running = perWorld((kind) => (kind === 'empty' ? {} : seed()));

// A calibration that has replayed its tasks, and whose judging no pool can take.
export const CALIBRATION_WAITING: RunningCalibrationResponseDto = {
  replayId: 'replay_calibration_waiting',
  startedAt: hoursAgo(7),
  spent: { amount: 3.2, currency: 'USD' },
  ceiling: { amount: 21, currency: 'USD' },
  pausedAt: null,
  waiting: {
    work: 'judging',
    reason: 'no-pool-matches',
    since: hoursAgo(6),
    quiet: null,
    image: null,
    until: null,
    harness: null,
  },
};

// The same calibration, whose judging only the platform pool can take while that pool is off.
export const CALIBRATION_WAITING_FOR_POOL: RunningCalibrationResponseDto = {
  ...CALIBRATION_WAITING,
  waiting: {
    work: 'judging',
    reason: 'platform-pool-disabled',
    since: hoursAgo(6),
    quiet: null,
    image: null,
    until: null,
    harness: null,
  },
};

// A calibration that stopped at its ceiling and waits for a higher one.
export const CALIBRATION_PAUSED: RunningCalibrationResponseDto = {
  replayId: 'replay_calibration_paused',
  startedAt: hoursAgo(9),
  spent: { amount: 9.1, currency: 'USD' },
  ceiling: { amount: 9, currency: 'USD' },
  pausedAt: hoursAgo(8),
  waiting: null,
};

// The station runs only this calibration, so none ended after it.
export const calibrateAt = (
  stationId: string,
  calibration: RunningCalibrationResponseDto,
): void => {
  running()[stationId] = {
    ...NOTHING,
    calibration: structuredClone(calibration),
  };
};

export const stationRunningReplaysOf = (
  stationId: string,
): StationRunningReplaysResponseDto => running()[stationId] ?? NOTHING;
