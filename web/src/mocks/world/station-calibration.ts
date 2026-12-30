import type {
  StationCalibrationResponseDto,
  StationOracleResponseDto,
} from '@/lib/api';
import { hoursAgo } from '@/mocks/clock';
import { perWorld } from '@/mocks/world';
import { stationSearchabilityOf } from '@/mocks/world/station-searchability';

// The replay with the answer that followed a calibration: it still runs, or it finished with room to improve.
export const ANSWER_REPLAYS = {
  running: {
    replayId: 'replay_oracle',
    candidateId: 'candidate_oracle',
    repeats: 2,
    state: 'running',
    referenceReplayId: 'replay_calibration',
    referenceState: 'finished',
    answered: 12,
    live: null,
    withAnswer: null,
    gain: null,
    roomToImprove: null,
    startedAt: hoursAgo(1),
    endedAt: null,
    spent: { amount: 1.84, currency: 'USD' },
    ceiling: { amount: 21, currency: 'USD' },
  },
  finished: {
    replayId: 'replay_oracle',
    candidateId: 'candidate_oracle',
    repeats: 2,
    state: 'finished',
    referenceReplayId: 'replay_calibration',
    referenceState: 'finished',
    answered: 12,
    live: 0.55,
    withAnswer: 0.8,
    gain: {
      gain: 0.25,
      low: 0.1,
      high: 0.4,
      significance: 'better',
      minGain: 0.05,
      tasks: 12,
    },
    roomToImprove: true,
    startedAt: hoursAgo(25),
    endedAt: hoursAgo(23),
    spent: { amount: 7.42, currency: 'USD' },
    ceiling: { amount: 21, currency: 'USD' },
  },
} satisfies Record<string, StationOracleResponseDto>;

// Spec was calibrated, and its searches are off.
const answers = perWorld((kind): Record<string, StationOracleResponseDto> =>
  kind === 'empty' ? {} : { station_spec: ANSWER_REPLAYS.finished },
);

export const answerReplayAt = (
  stationId: string,
  oracle: StationOracleResponseDto,
): void => {
  answers()[stationId] = structuredClone(oracle);
};

export const stationCalibrationOf = (
  stationId: string,
): StationCalibrationResponseDto => {
  const { calibration, judge } = stationSearchabilityOf(stationId);

  return {
    stationId,
    setId: `set_${stationId}`,
    status: calibration,
    shortfalls: [],
    borderlines: [],
    caveat: null,
    sidesRead: [],
    reading: null,
    measuringReplayId: null,
    oracle: answers()[stationId] ?? null,
    refuses: true,
    minSuccess: 0.7,
    maxSentBackSuccess: 0.3,
    maxDiscordance: 0.2,
    minTasks: 10,
    minSideTasks: 5,
    judge,
  };
};
