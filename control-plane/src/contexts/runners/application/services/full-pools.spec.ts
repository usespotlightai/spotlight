import { FullPools } from '@runners/application/services/full-pools';
import { describe, expect, it } from 'vitest';

const at = new Date('2026-12-20T20:00:00Z');
const later = (ms: number): Date => new Date(at.getTime() + ms);

describe('FullPools', () => {
  it('holds a pool for 5 seconds after its first 429', () => {
    const full = new FullPools();

    full.noteFull('p', at, null);

    expect(full.holds('p', later(4_999))).toBe(true);
    expect(full.holds('p', later(5_000))).toBe(false);
    expect(full.holds('other', at)).toBe(false);
  });

  it('holds longer with each 429 in a row', () => {
    const full = new FullPools();

    full.noteFull('p', at, null);
    full.noteFull('p', later(5_000), null);

    expect(full.holds('p', later(14_999))).toBe(true);
    expect(full.holds('p', later(15_000))).toBe(false);
  });

  it('starts again from 5 seconds once the pool accepts work', () => {
    const full = new FullPools();

    full.noteFull('p', at, null);
    full.noteFull('p', at, null);
    full.noteAccepted('p', at);
    full.noteFull('p', at, null);

    expect(full.holds('p', later(5_000))).toBe(false);
  });

  it('starts again from 5 seconds when the last hold ended over a minute ago', () => {
    const full = new FullPools();

    full.noteFull('p', at, null);
    full.noteFull('p', later(5_000), null);
    full.noteFull('p', later(15_000 + 60_000), null);

    expect(full.holds('p', later(75_000 + 5_000))).toBe(false);
  });

  it('holds a pool as long as its Retry-After says', () => {
    const full = new FullPools();

    full.noteFull('p', at, 120_000);

    expect(full.holds('p', later(119_999))).toBe(true);
    expect(full.holds('p', later(120_000))).toBe(false);
  });

  it('waits out the longest Retry-After of calls made together, whichever answers last', () => {
    const full = new FullPools();

    full.noteFull('p', at, 120_000);
    full.noteFull('p', later(100), 1_000);
    full.noteFull('p', later(200), null);

    expect(full.holds('p', later(119_999))).toBe(true);
    expect(full.holds('p', later(120_000))).toBe(false);
  });

  it('still holds a pool that accepts, after its 429, a call made before it', () => {
    const full = new FullPools();

    full.noteFull('p', later(1_000), 120_000);
    full.noteAccepted('p', at);

    expect(full.holds('p', later(120_999))).toBe(true);

    full.noteAccepted('p', later(121_000));
    full.noteFull('p', later(122_000), null);

    expect(full.holds('p', later(126_999))).toBe(true);
    expect(full.holds('p', later(127_000))).toBe(false);
  });
});
