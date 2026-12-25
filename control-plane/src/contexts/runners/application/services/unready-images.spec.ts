import { UnreadyImages } from '@runners/application/services/unready-images';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { describe, expect, it } from 'vitest';

const at = new Date('2026-12-25T10:00:00Z');
const later = (ms: number): Date => new Date(at.getTime() + ms);

const WIDGETS = RunnerImage.of('ghcr.io/acme/widgets:1');
const GEARS = RunnerImage.of('ghcr.io/acme/gears:1');

const answered = (ms: number, retryAfterMs: number | null = 15_000) => ({
  calledAt: later(ms),
  answeredAt: later(ms),
  retryAfterMs,
});

// The pool may be asked for no work with this image then.
const isHeld = (
  unready: UnreadyImages,
  poolId: string,
  image: RunnerImage | null,
  now: Date,
): boolean =>
  unready
    .roomsIn(poolId, now)
    .some((each) => each.left === 0 && each.image?.value === image?.value);

describe('UnreadyImages', () => {
  it('holds only the image that the pool is not ready for, in that pool', () => {
    const unready = new UnreadyImages();

    unready.noteNotReady('p', WIDGETS, answered(0));

    expect(isHeld(unready, 'p', WIDGETS, later(14_999))).toBe(true);
    expect(isHeld(unready, 'p', WIDGETS, later(15_000))).toBe(false);
    expect(isHeld(unready, 'p', GEARS, at)).toBe(false);
    expect(isHeld(unready, 'p', null, at)).toBe(false);
    expect(isHeld(unready, 'other', WIDGETS, at)).toBe(false);
  });

  it('holds work that names no image apart from work that names one', () => {
    const unready = new UnreadyImages();

    unready.noteNotReady('p', null, answered(0));

    expect(isHeld(unready, 'p', null, at)).toBe(true);
    expect(isHeld(unready, 'p', WIDGETS, at)).toBe(false);
  });

  it('gives an image room for one piece of work after its hold, and any number once the pool accepts one', () => {
    const unready = new UnreadyImages();

    unready.noteNotReady('p', WIDGETS, answered(0));
    unready.noteNotReady('p', GEARS, answered(10_000));

    expect(unready.roomsIn('p', later(15_000))).toEqual([
      { image: WIDGETS, left: 1 },
      { image: GEARS, left: 0 },
    ]);
    expect(unready.roomsIn('other', later(15_000))).toEqual([]);

    unready.noteAccepted('p', WIDGETS, later(15_000));

    expect(unready.roomsIn('p', later(15_000))).toEqual([
      { image: GEARS, left: 0 },
    ]);
  });

  it('lets one piece of work ask at a time after the hold, and the next once the pool answered', () => {
    const unready = new UnreadyImages();

    unready.noteNotReady('p', WIDGETS, answered(0));

    expect(unready.ask('p', WIDGETS, later(14_999))).toBeNull();

    const done = unready.ask('p', WIDGETS, later(15_000));

    expect(done).not.toBeNull();
    expect(unready.ask('p', WIDGETS, later(15_000))).toBeNull();
    expect(unready.ask('p', GEARS, later(15_000))).not.toBeNull();

    done?.();

    expect(unready.ask('p', WIDGETS, later(15_000))).not.toBeNull();
  });

  it('lets any number ask for an image that is not held', () => {
    const unready = new UnreadyImages();

    expect(unready.ask('p', WIDGETS, at)).not.toBeNull();
    expect(unready.ask('p', WIDGETS, at)).not.toBeNull();
  });

  it('keeps the hold when the pool accepts a call made before it', () => {
    const unready = new UnreadyImages();

    unready.noteNotReady('p', WIDGETS, {
      calledAt: at,
      answeredAt: later(1_000),
      retryAfterMs: 15_000,
    });
    unready.noteAccepted('p', WIDGETS, at);

    expect(isHeld(unready, 'p', WIDGETS, later(15_999))).toBe(true);
  });

  it('holds longer with each such answer in a row that names no time', () => {
    const unready = new UnreadyImages();

    unready.noteNotReady('p', WIDGETS, answered(0, null));
    unready.noteNotReady('p', WIDGETS, answered(5_000, null));

    expect(isHeld(unready, 'p', WIDGETS, later(14_999))).toBe(true);
    expect(isHeld(unready, 'p', WIDGETS, later(15_000))).toBe(false);
  });

  it('forgets an image a minute after its hold, so that any number may ask again', () => {
    const unready = new UnreadyImages();

    unready.noteNotReady('p', WIDGETS, answered(0));
    unready.noteNotReady('p', GEARS, answered(75_000));

    expect(unready.roomsIn('p', later(75_000))).toEqual([
      { image: GEARS, left: 0 },
    ]);
  });
});
