export const MAX_REPEATS = 5;

// The repeats of a task that go out together, so that an A/A reads them.
export const PAIRED_REPEATS = 2;

export const isValidRepeatCount = (repeats: number): boolean =>
  Number.isInteger(repeats) && repeats >= 1 && repeats <= MAX_REPEATS;

const CALIBRATION_REPEATS = 3;

export const baselineRepeatsFor = (repeats: number): number =>
  Math.max(repeats, CALIBRATION_REPEATS);
