import {
  bootstrapIntervalOf,
  bootstrapped,
  meanOf,
  seededRandom,
} from '@shared-kernel/domain/services/bootstrap';
import { describe, expect, it } from 'vitest';

describe('seededRandom', () => {
  it('draws the same numbers from the same seed, and others from another', () => {
    const one = seededRandom('replay_1');
    const again = seededRandom('replay_1');
    const other = seededRandom('replay_2');
    const drawn = Array.from({ length: 5 }, () => one());

    expect(Array.from({ length: 5 }, () => again())).toEqual(drawn);
    expect(Array.from({ length: 5 }, () => other())).not.toEqual(drawn);
    expect(drawn.every((each) => each >= 0 && each < 1)).toBe(true);
  });
});

describe('bootstrapped', () => {
  it('reads the mean of paired differences with its interval', () => {
    const read = bootstrapped([0.5, 0.5, 0.5, 0.5], 'pair');

    expect(read).toEqual({ mean: 0.5, low: 0.5, high: 0.5 });
  });

  it('has no interval without a value', () => {
    expect(bootstrapped([], 'pair')).toBeNull();
  });
});

describe('bootstrapIntervalOf', () => {
  const difference = ([
    before = [],
    after = [],
  ]: readonly (readonly number[])[]) =>
    before.length === 0 || after.length === 0
      ? null
      : meanOf(after) - meanOf(before);

  it('resamples each sample apart, and reads the statistic of the samples as given', () => {
    const read = bootstrapIntervalOf(
      [
        [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      ],
      difference,
      'change',
    );

    expect(read).toEqual({ estimate: 1, low: 1, high: 1 });
  });

  it('brackets a difference of two noisy samples, and is the same each time it is read', () => {
    const before = Array.from({ length: 30 }, (_, at) => at % 2);
    const after = Array.from({ length: 10 }, (_, at) => (at % 5 === 0 ? 1 : 0));
    const read = bootstrapIntervalOf([before, after], difference, 'change');

    expect(read?.estimate).toBeCloseTo(0.2 - 0.5);
    expect(read?.low).toBeLessThan(-0.3);
    expect(read?.high).toBeGreaterThan(-0.3);
    expect(bootstrapIntervalOf([before, after], difference, 'change')).toEqual(
      read,
    );
  });

  it('has no interval where the statistic of the samples as given is unknown', () => {
    expect(bootstrapIntervalOf([[], [1]], difference, 'change')).toBeNull();
  });

  it('leaves out resamples whose statistic is unknown', () => {
    const ratio = ([values = []]: readonly (readonly number[])[]) => {
      const counted = values.filter((each) => each > 0).length;

      return counted === 0 ? null : values.length / counted;
    };
    const read = bootstrapIntervalOf([[0, 0, 0, 1]], ratio, 'ratio');

    expect(read?.estimate).toBe(4);
    expect(read?.low).toBeGreaterThanOrEqual(1);
    expect(read?.high).toBeLessThanOrEqual(4);
  });
});
