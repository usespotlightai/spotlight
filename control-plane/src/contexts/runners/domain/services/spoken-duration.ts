const MINUTE_MS = 60_000;

const HOUR_MS = 60 * MINUTE_MS;

const counted = (count: number, unit: string): string =>
  `${count} ${unit}${count === 1 ? '' : 's'}`;

export const spokenDuration = (ms: number): string => {
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms % MINUTE_MS !== 0) {
    throw new RangeError(
      `${ms} milliseconds is not a whole number of minutes or hours`,
    );
  }

  return ms % HOUR_MS === 0
    ? counted(ms / HOUR_MS, 'hour')
    : counted(ms / MINUTE_MS, 'minute');
};
