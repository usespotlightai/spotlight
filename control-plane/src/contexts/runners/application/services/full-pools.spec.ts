import { FullPools } from '@runners/application/services/full-pools';
import { describe, expect, it } from 'vitest';

const at = new Date('2026-12-20T20:00:00Z');
const later = (ms: number): Date => new Date(at.getTime() + ms);

describe('FullPools', () => {
  it('holds a pool for 5 seconds after its first 429', () => {
    const full = new FullPools();

    full.noteFull('p', { calledAt: at, answeredAt: at, retryAfterMs: null });

    expect(full.holds('p', later(4_999))).toBe(true);
    expect(full.holds('p', later(5_000))).toBe(false);
    expect(full.holds('other', at)).toBe(false);
  });

  it('holds longer with each 429 in a row', () => {
    const full = new FullPools();

    full.noteFull('p', { calledAt: at, answeredAt: at, retryAfterMs: null });
    full.noteFull('p', {
      calledAt: later(5_000),
      answeredAt: later(5_000),
      retryAfterMs: null,
    });

    expect(full.holds('p', later(14_999))).toBe(true);
    expect(full.holds('p', later(15_000))).toBe(false);
  });

  it('starts again from 5 seconds once the pool accepts work', () => {
    const full = new FullPools();

    full.noteFull('p', { calledAt: at, answeredAt: at, retryAfterMs: null });
    full.noteFull('p', { calledAt: at, answeredAt: at, retryAfterMs: null });
    full.noteAccepted('p', at);
    full.noteFull('p', { calledAt: at, answeredAt: at, retryAfterMs: null });

    expect(full.holds('p', later(5_000))).toBe(false);
  });

  it('starts again from 5 seconds when the last hold ended over a minute ago', () => {
    const full = new FullPools();

    full.noteFull('p', { calledAt: at, answeredAt: at, retryAfterMs: null });
    full.noteFull('p', {
      calledAt: later(5_000),
      answeredAt: later(5_000),
      retryAfterMs: null,
    });
    full.noteFull('p', {
      calledAt: later(15_000 + 60_000),
      answeredAt: later(15_000 + 60_000),
      retryAfterMs: null,
    });

    expect(full.holds('p', later(75_000 + 5_000))).toBe(false);
  });

  it('holds a pool as long as its Retry-After says', () => {
    const full = new FullPools();

    full.noteFull('p', { calledAt: at, answeredAt: at, retryAfterMs: 120_000 });

    expect(full.holds('p', later(119_999))).toBe(true);
    expect(full.holds('p', later(120_000))).toBe(false);
  });

  it('counts the 429s of calls made together as one, and one of a later call as the next', () => {
    const full = new FullPools();
    const together = (calledMs: number, answeredMs: number): void => {
      full.noteFull('p', {
        calledAt: later(calledMs),
        answeredAt: later(answeredMs),
        retryAfterMs: null,
      });
    };

    together(0, 100);
    together(0, 200);
    together(0, 300);

    expect(full.holds('p', later(5_299))).toBe(true);
    expect(full.holds('p', later(5_300))).toBe(false);

    together(5_300, 5_400);
    together(5_300, 5_500);

    expect(full.holds('p', later(15_499))).toBe(true);
    expect(full.holds('p', later(15_500))).toBe(false);
  });

  it('waits out the longest Retry-After of calls made together, whichever answers last', () => {
    const full = new FullPools();

    full.noteFull('p', { calledAt: at, answeredAt: at, retryAfterMs: 120_000 });
    full.noteFull('p', {
      calledAt: at,
      answeredAt: later(100),
      retryAfterMs: 1_000,
    });
    full.noteFull('p', {
      calledAt: at,
      answeredAt: later(200),
      retryAfterMs: null,
    });

    expect(full.holds('p', later(119_999))).toBe(true);
    expect(full.holds('p', later(120_000))).toBe(false);
  });

  it('still holds a pool that accepts, after its 429, a call made before it', () => {
    const full = new FullPools();

    full.noteFull('p', {
      calledAt: at,
      answeredAt: later(1_000),
      retryAfterMs: 120_000,
    });
    full.noteAccepted('p', at);

    expect(full.holds('p', later(120_999))).toBe(true);

    full.noteAccepted('p', later(121_000));
    full.noteFull('p', {
      calledAt: later(122_000),
      answeredAt: later(122_000),
      retryAfterMs: null,
    });

    expect(full.holds('p', later(126_999))).toBe(true);
    expect(full.holds('p', later(127_000))).toBe(false);
  });
});
