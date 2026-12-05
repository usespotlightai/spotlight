import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';

const DEFAULT_MIN_CALIBRATED_SUCCESS = 0.7;

const DEFAULT_MAX_CALIBRATED_DISCORDANCE = 0.2;

// Mirrors the success bar: at most this share of replays of first runs people sent back may succeed.
const DEFAULT_MAX_SENT_BACK_SUCCESS = 0.3;

const MIN_CALIBRATED_TASKS = 10;

// Tasks a side needs before its rate is read; both sides together need MIN_CALIBRATED_TASKS.
const MIN_SIDE_TASKS = 5;

const isShare = (value: number): boolean =>
  Number.isFinite(value) && value >= 0 && value <= 1;

export class CalibrationStandard {
  private constructor(
    readonly minSuccess: number,
    readonly maxDiscordance: number,
    readonly maxSentBackSuccess: number,
    readonly minTasks: number,
    readonly minSideTasks: number,
    readonly refuses: boolean,
  ) {}

  static of(input: {
    minSuccess?: number;
    maxDiscordance?: number;
    maxSentBackSuccess?: number;
    refuses?: boolean;
  }): CalibrationStandard {
    const minSuccess = input.minSuccess ?? DEFAULT_MIN_CALIBRATED_SUCCESS;
    const maxDiscordance =
      input.maxDiscordance ?? DEFAULT_MAX_CALIBRATED_DISCORDANCE;
    const maxSentBackSuccess =
      input.maxSentBackSuccess ?? DEFAULT_MAX_SENT_BACK_SUCCESS;

    if (
      !isShare(minSuccess) ||
      !isShare(maxDiscordance) ||
      !isShare(maxSentBackSuccess)
    ) {
      throw new InvalidSearchError(
        'calibration success, sent-back success and discordance must each be from 0 to 1',
      );
    }

    return new CalibrationStandard(
      minSuccess,
      maxDiscordance,
      maxSentBackSuccess,
      MIN_CALIBRATED_TASKS,
      MIN_SIDE_TASKS,
      input.refuses ?? true,
    );
  }
}
