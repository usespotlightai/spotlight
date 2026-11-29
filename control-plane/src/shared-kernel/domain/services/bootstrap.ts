export interface Bootstrapped {
  readonly mean: number;
  readonly low: number;
  readonly high: number;
}

export interface BootstrapInterval {
  readonly estimate: number;
  readonly low: number;
  readonly high: number;
}

export type Samples<T> = readonly (readonly T[])[];

const RESAMPLES = 2000;

const LOW_TAIL = 0.025;

const HIGH_TAIL = 0.975;

const hashOf = (seed: string): number => {
  let hash = 2166136261;

  for (let at = 0; at < seed.length; at += 1) {
    hash ^= seed.charCodeAt(at);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
};

export const seededRandom = (seed: string): (() => number) => {
  let state = hashOf(seed);

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

export const meanOf = (values: readonly number[]): number =>
  values.reduce((sum, each) => sum + each, 0) / values.length;

const resampled = <T>(
  values: readonly T[],
  random: () => number,
): readonly T[] =>
  Array.from(
    { length: values.length },
    () => values[Math.floor(random() * values.length)],
  );

export const bootstrapIntervalOf = <T>(
  samples: Samples<T>,
  statistic: (samples: Samples<T>) => number | null,
  seed: string,
): BootstrapInterval | null => {
  const estimate = statistic(samples);

  if (estimate === null) {
    return null;
  }

  const random = seededRandom(seed);
  const drawn = Array.from({ length: RESAMPLES }, () =>
    statistic(samples.map((sample) => resampled(sample, random))),
  )
    .filter((each) => each !== null)
    .sort((one, other) => one - other);

  if (drawn.length === 0) {
    return null;
  }

  return {
    estimate,
    low: drawn[Math.floor(drawn.length * LOW_TAIL)],
    high: drawn[Math.ceil(drawn.length * HIGH_TAIL) - 1],
  };
};

export const bootstrapped = (
  values: readonly number[],
  seed: string,
): Bootstrapped | null => {
  if (values.length === 0) {
    return null;
  }

  const read = bootstrapIntervalOf(
    [values],
    ([sample]) => meanOf(sample),
    seed,
  );

  return read && { mean: read.estimate, low: read.low, high: read.high };
};
