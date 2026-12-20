import { FullPools } from '@runners/application/services/full-pools';
import { describe, expect, it } from 'vitest';

const at = new Date('2026-12-20T20:00:00Z');
const later = (ms: number): Date => new Date(at.getTime() + ms);

describe('FullPools', () => {
  it('holds a pool for 5 seconds after its first 429', () => {
    const full = new FullPools();

    full.answeredFull('p', at, null);

    expect(full.holds('p', later(4_999))).toBe(true);
    expect(full.holds('p', later(5_000))).toBe(false);
    expect(full.holds('other', at)).toBe(false);
  });

  it('holds longer with each 429 in a row', () => {
    const full = new FullPools();

    full.answeredFull('p', at, null);
    full.answeredFull('p', later(5_000), null);

    expect(full.holds('p', later(14_999))).toBe(true);
    expect(full.holds('p', later(15_000))).toBe(false);
  });

  it('starts again from 5 seconds once the pool accepts work', () => {
    const full = new FullPools();

    full.answeredFull('p', at, null);
    full.answeredFull('p', at, null);
    full.accepted('p');
    full.answeredFull('p', at, null);

    expect(full.holds('p', later(5_000))).toBe(false);
  });

  it('holds a pool as long as its Retry-After says', () => {
    const full = new FullPools();

    full.answeredFull('p', at, 120_000);

    expect(full.holds('p', later(119_999))).toBe(true);
    expect(full.holds('p', later(120_000))).toBe(false);
  });
});
