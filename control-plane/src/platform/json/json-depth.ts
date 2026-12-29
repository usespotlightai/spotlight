/** JSON.stringify calls itself for each level, and fails from about 5,000 of them on. */
export const MOST_RECEIVED_LEVELS = 1_000;

/** Whether a value has more levels of lists and objects than `most`. */
export const isDeeperThan = (value: unknown, most: number): boolean =>
  typeof value === 'object' &&
  value !== null &&
  (most === 0 ||
    Object.values(value).some((each) => isDeeperThan(each, most - 1)));
