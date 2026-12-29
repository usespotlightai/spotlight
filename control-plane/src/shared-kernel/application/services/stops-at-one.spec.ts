import { StopsAtOne } from '@shared-kernel/application/services/stops-at-one';
import { describe, expect, it } from 'vitest';

const timesUntilTooOften = (stops: StopsAtOne, key: string): number => {
  let times = 1;

  while (!stops.tooOftenAt(key)) {
    times += 1;
  }

  return times;
};

describe('an outage that stops at one entry', () => {
  it('is too often there the fifth time, and is counted anew from then on', () => {
    const stops = new StopsAtOne();

    expect(timesUntilTooOften(stops, 'a')).toBe(5);
    expect(timesUntilTooOften(stops, 'a')).toBe(5);
  });

  it('is counted for each entry, whichever others it stops at in between', () => {
    const stops = new StopsAtOne();
    const rounds = [1, 2, 3, 4, 5].map(() =>
      ['a', 'b'].map((key) => stops.tooOftenAt(key)),
    );

    expect(rounds).toEqual([
      [false, false],
      [false, false],
      [false, false],
      [false, false],
      [true, true],
    ]);
  });

  it('is counted anew at an entry that worked, and only there', () => {
    const stops = new StopsAtOne();

    for (let times = 0; times < 4; times += 1) {
      stops.tooOftenAt('a');
      stops.tooOftenAt('b');
    }
    stops.passed('a');

    expect(stops.tooOftenAt('a')).toBe(false);
    expect(stops.tooOftenAt('b')).toBe(true);
  });

  it('is forgotten at the entry it stopped at longest ago, past a thousand of them', () => {
    const stops = new StopsAtOne();

    for (let times = 0; times < 4; times += 1) {
      stops.tooOftenAt('old');
    }
    for (let at = 0; at < 999; at += 1) {
      stops.tooOftenAt(`other_${at}`);
    }
    for (let times = 0; times < 4; times += 1) {
      stops.tooOftenAt('recent');
    }

    expect(stops.tooOftenAt('recent')).toBe(true);
    expect(stops.tooOftenAt('old')).toBe(false);
  });
});
