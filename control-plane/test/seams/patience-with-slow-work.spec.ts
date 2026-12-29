import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { patienceOf } from '../support/eventually';

const PATIENCE = { still: 20_000, atMost: 120_000 };
const PAUSE_MS = 200;

// How long the wait lasts for work that shows `openAt` after so many milliseconds, or null when the work ends first.
const gaveUpAfter = (
  openAt: (ms: number) => readonly string[],
  plannedAfter: readonly number[] = [],
): number | null => {
  const startedAt = Date.now();
  const waitsOnFor = patienceOf(PATIENCE);
  const planned = plannedAfter.map((ms) => new Date(startedAt + ms));

  for (;;) {
    const passed = Date.now() - startedAt;
    const open = openAt(passed);

    if (open.length === 0) {
      return null;
    }
    if (!waitsOnFor(open, planned)) {
      return passed;
    }

    vi.advanceTimersByTime(PAUSE_MS);
  }
};

describe('patienceOf', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for slow work that ends one entry every 15 seconds', () => {
    const entries = ['a', 'b', 'c', 'd', 'e'];

    expect(
      gaveUpAfter((ms) => entries.slice(Math.floor(ms / 15_000))),
    ).toBeNull();
  });

  it('gives up on work that hangs from the start', () => {
    expect(gaveUpAfter(() => ['a', 'b'])).toBe(PATIENCE.still);
  });

  it('gives up on work that hangs after it moved', () => {
    expect(gaveUpAfter((ms) => (ms < 15_000 ? ['a', 'b'] : ['b']))).toBe(
      15_000 + PATIENCE.still,
    );
  });

  it('waits for a planned try, though nothing moves until then', () => {
    expect(
      gaveUpAfter((ms) => (ms < 32_000 ? ['a'] : []), [32_000]),
    ).toBeNull();
  });

  it('gives up on work that hangs after its planned try', () => {
    expect(gaveUpAfter(() => ['a'], [32_000, 90_000])).toBe(
      32_000 + PATIENCE.still,
    );
  });

  it('gives up as soon as without a plan when the try comes after the wait', () => {
    expect(gaveUpAfter(() => ['a'], [PATIENCE.atMost])).toBe(PATIENCE.still);
  });

  it('never waits longer in all for a planned try', () => {
    expect(gaveUpAfter(() => ['a'], [110_000])).toBe(PATIENCE.atMost);
  });

  it('gives up in the end on work that changes for ever', () => {
    expect(gaveUpAfter((ms) => [`turn ${Math.floor(ms / 1_000)}`])).toBe(
      PATIENCE.atMost,
    );
  });
});
