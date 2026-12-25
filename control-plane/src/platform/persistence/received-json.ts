/**
 * What one JSON that comes from outside may take. All of up to 64 MB fits, which is what Spotlight accepts, unless it
 * holds numbers such as 1e20, which JavaScript writes out.
 */
export const MOST_RECEIVED_BYTES = 128 * 1024 * 1024;

/** JSON.stringify calls itself for each level, and fails from about 5,000 of them on. */
export const MOST_RECEIVED_LEVELS = 1_000;

/** Whether a value has more levels of lists and objects than `most`. */
export const isDeeperThan = (value: unknown, most: number): boolean =>
  typeof value === 'object' &&
  value !== null &&
  (most === 0 ||
    Object.values(value).some((each) => isDeeperThan(each, most - 1)));
