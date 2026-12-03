import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';

const DEFAULT_MIN_CALIBRATED_SUCCESS = 0.7;

const DEFAULT_MAX_CALIBRATED_DISCORDANCE = 0.2;

const MIN_CALIBRATED_TASKS = 10;

const isShare = (value: number): boolean =>
  Number.isFinite(value) && value >= 0 && value <= 1;

export class CalibrationStandard {
  private constructor(
    readonly minSuccess: number,
    readonly maxDiscordance: number,
    readonly minTasks: number,
    readonly refuses: boolean,
  ) {}

  static of(input: {
    minSuccess?: number;
    maxDiscordance?: number;
    refuses?: boolean;
  }): CalibrationStandard {
    const minSuccess = input.minSuccess ?? DEFAULT_MIN_CALIBRATED_SUCCESS;
    const maxDiscordance =
      input.maxDiscordance ?? DEFAULT_MAX_CALIBRATED_DISCORDANCE;

    if (!isShare(minSuccess) || !isShare(maxDiscordance)) {
      throw new InvalidSearchError(
        'calibration success and discordance must each be from 0 to 1',
      );
    }

    return new CalibrationStandard(
      minSuccess,
      maxDiscordance,
      MIN_CALIBRATED_TASKS,
      input.refuses ?? true,
    );
  }
}
