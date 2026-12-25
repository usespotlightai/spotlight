import {
  type HoldAnswer,
  ProvisionHold,
} from '@runners/domain/value-objects/provision-hold.vo';
import { describe, expect, it } from 'vitest';

const after = (ms: number): Date =>
  new Date(Date.parse('2026-12-20T10:00:00Z') + ms);

const answered = (
  calledMs: number,
  answeredMs: number,
  retryAfterMs: number | null = null,
): HoldAnswer => ({
  calledAt: after(calledMs),
  answeredAt: after(answeredMs),
  retryAfterMs,
});

const lastsUntil = (hold: ProvisionHold, ms: number): boolean =>
  hold.holdsAt(after(ms - 1)) && !hold.holdsAt(after(ms));

describe('ProvisionHold', () => {
  it('counts the 429s of calls made together as one, and that of a later call as the next', () => {
    const together = ProvisionHold.first(answered(0, 100))
      .after(answered(0, 200))
      .after(answered(0, 300));

    expect(lastsUntil(together, 5_300)).toBe(true);
    expect(
      lastsUntil(
        together.after(answered(5_300, 5_400)).after(answered(5_300, 5_500)),
        15_500,
      ),
    ).toBe(true);
  });

  it('keeps the longest wait of calls made together, whichever answers last', () => {
    expect(
      lastsUntil(
        ProvisionHold.first(answered(0, 0, 120_000))
          .after(answered(0, 100, 1_000))
          .after(answered(0, 200)),
        120_000,
      ),
    ).toBe(true);
  });

  it('counts from the first again when a 429 comes a minute or more after the last wait ended', () => {
    const hold = ProvisionHold.first(answered(0, 0));

    expect(lastsUntil(hold.after(answered(64_000, 64_999)), 74_999)).toBe(true);
    expect(lastsUntil(hold.after(answered(64_000, 65_000)), 70_000)).toBe(true);
  });

  it('has no room while it lasts, room for one until a minute after, and then any', () => {
    const hold = ProvisionHold.first(answered(0, 0, 15_000));

    expect(hold.roomAt(after(14_999))).toBe(0);
    expect(hold.roomAt(after(15_000))).toBe(1);
    expect(hold.roomAt(after(74_999))).toBe(1);
    expect(hold.roomAt(after(75_000))).toBeNull();
  });

  it('is over once the pool accepts a call made since the 429 came, not one made before', () => {
    const hold = ProvisionHold.first(answered(0, 1_000, 120_000));

    expect(hold.isOverOnceAccepted(after(999))).toBe(false);
    expect(hold.isOverOnceAccepted(after(1_000))).toBe(true);
  });
});
