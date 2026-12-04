import {
  DevClock,
  type DevClockStore,
  devClockStepOf,
} from '@platform/time/dev-clock';
import { SystemClock } from '@platform/time/system-clock';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const DAY_MS = 24 * 60 * 60_000;
const REAL = new Date('2026-12-04T10:00:00.000Z');

class StoredAhead implements DevClockStore {
  constructor(public stored = 0) {}

  aheadMs(): Promise<number> {
    return Promise.resolve(this.stored);
  }

  advance(byMs: number): Promise<number> {
    this.stored += byMs;
    return Promise.resolve(this.stored);
  }

  rewind(): Promise<void> {
    this.stored = 0;
    return Promise.resolve();
  }
}

const realClock = (): SystemClock =>
  Object.assign(new SystemClock(), { now: () => REAL });

const clockOn = (
  store: DevClockStore,
  logger = partial<LoggerPort>({ warn: vi.fn() }),
) => new DevClock(realClock(), store, logger).load();

describe('DevClock', () => {
  it('runs as far ahead as it was before a restart, and says so', async () => {
    const warn = vi.fn();
    const clock = await clockOn(
      new StoredAhead(DAY_MS),
      partial<LoggerPort>({ warn }),
    );

    expect(clock.now()).toEqual(new Date(REAL.getTime() + DAY_MS));
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ aheadMs: DAY_MS }),
      expect.stringContaining('Dev clock is on'),
    );
  });

  it('keeps real time until moved', async () => {
    const clock = await clockOn(new StoredAhead());

    expect(clock.now()).toEqual(REAL);
  });

  it('moves forward by the step, adding up, and logs each move', async () => {
    const warn = vi.fn();
    const store = new StoredAhead();
    const clock = await clockOn(store, partial<LoggerPort>({ warn }));

    await clock.advance(8 * DAY_MS);
    await clock.advance(DAY_MS);

    expect(clock.now()).toEqual(new Date(REAL.getTime() + 9 * DAY_MS));
    expect(store.stored).toBe(9 * DAY_MS);
    expect(warn).toHaveBeenLastCalledWith(
      expect.objectContaining({ byMs: DAY_MS, aheadMs: 9 * DAY_MS }),
      'Dev clock moved forward',
    );
  });

  it('goes back on real time when rewound', async () => {
    const store = new StoredAhead(3 * DAY_MS);
    const clock = await clockOn(store);

    await clock.rewind();

    expect(clock.now()).toEqual(REAL);
    expect(store.stored).toBe(0);
  });
});

describe('devClockStepOf', () => {
  it.each([
    ['8d', 8 * DAY_MS],
    ['12h', 12 * 60 * 60_000],
    ['90m', 90 * 60_000],
    [' 1d ', DAY_MS],
  ])('reads %s', (raw, ms) => {
    expect(devClockStepOf(raw)).toBe(ms);
  });

  it.each(['0d', '-1d', '8', '8w', '1.5d', '', 8, null, undefined])(
    'refuses %s, so the clock only ever moves forward',
    (raw) => {
      expect(devClockStepOf(raw)).toBeNull();
    },
  );
});
