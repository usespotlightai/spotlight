import {
  clockLeadMsOf,
  onSpotlightClock,
} from '@maintenance/domain/value-objects/clock-lead';
import { describe, expect, it } from 'vitest';

const DAY_MS = 24 * 60 * 60 * 1_000;

describe('clockLeadMsOf', () => {
  it('reads a clock moved 29 days ahead as 29 days', () => {
    const wall = new Date('2026-12-10T19:42:44.000Z');

    expect(
      clockLeadMsOf(new Date(wall.getTime() + 29 * DAY_MS + 3), wall),
    ).toBe(29 * DAY_MS);
  });

  it('reads two readings of one clock as no lead', () => {
    expect(
      clockLeadMsOf(
        new Date('2026-12-10T19:42:44.001Z'),
        new Date('2026-12-10T19:42:44.000Z'),
      ),
    ).toBe(0);
  });
});

describe('onSpotlightClock', () => {
  it('moves a GitHub time onto a clock 29 days ahead', () => {
    expect(
      onSpotlightClock(new Date('2026-12-10T19:42:44.000Z'), 29 * DAY_MS),
    ).toEqual(new Date('2027-01-08T19:42:44.000Z'));
  });
});
