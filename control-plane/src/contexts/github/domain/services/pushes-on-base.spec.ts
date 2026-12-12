import {
  baseMovedUnder,
  headsAgainstBase,
} from '@github/domain/services/pushes-on-base';
import { describe, expect, it } from 'vitest';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 10, 10, minute));

const LATER = at(59);

describe('headsAgainstBase', () => {
  const base = [
    { id: 10, after: 'base_1', at: at(1) },
    { id: 20, after: 'base_2', at: at(2) },
    { id: 40, after: 'base_3', at: at(4) },
  ];

  it('reads the base tip of the push that left the branch at a head, and the tip by the branch’s next push', () => {
    expect(
      headsAgainstBase(
        ['head_1', 'head_2'],
        [
          { id: 15, after: 'head_1', at: at(1) },
          { id: 30, after: 'head_2', at: at(3) },
          { id: 50, after: 'head_3', at: at(5) },
        ],
        base,
        { onGitHub: LATER },
      ),
    ).toEqual([
      {
        head: 'head_1',
        baseTip: 'base_1',
        baseThen: 'base_2',
      },
      {
        head: 'head_2',
        baseTip: 'base_2',
        baseThen: 'base_3',
      },
    ]);
  });

  it('reads the base as it was when the head was sent back, though the branch never took another push', () => {
    expect(
      headsAgainstBase(
        ['head_1'],
        [{ id: 15, after: 'head_1', at: at(1) }],
        base,
        { onGitHub: at(3) },
      ),
    ).toEqual([
      {
        head: 'head_1',
        baseTip: 'base_1',
        baseThen: 'base_2',
      },
    ]);
  });

  it('says the base stood still when the branch pushed again first', () => {
    expect(
      headsAgainstBase(
        ['head_1'],
        [
          { id: 21, after: 'head_1', at: at(2) },
          { id: 25, after: 'head_2', at: at(3) },
        ],
        base,
        { onGitHub: LATER },
      ),
    ).toEqual([
      {
        head: 'head_1',
        baseTip: 'base_2',
        baseThen: 'base_2',
      },
    ]);
  });

  it('reads nothing of a head GitHub never took a push of, or one older than the base pushes it knows', () => {
    expect(
      headsAgainstBase(
        ['gone', 'early'],
        [{ id: 5, after: 'early', at: at(0) }],
        base,
        { onGitHub: LATER },
      ),
    ).toEqual([]);
  });
});

describe('the send-back on Spotlight’s clock (R11-P3-30)', () => {
  const base = [
    { id: 20, after: 'base_2', at: at(2) },
    { id: 40, after: 'base_3', at: at(10) },
    { id: 60, after: 'base_4', at: at(40) },
  ];
  const thenAfter = (afterRunStartMs: number | null) =>
    headsAgainstBase(
      ['head_1'],
      [{ id: 30, after: 'head_1', at: at(5) }],
      base,
      { afterRunStartMs },
    )[0]?.baseThen;

  it('reads the base by how long after the run started it was sent back, counted from the head’s push on GitHub’s clock', () => {
    expect(thenAfter(10 * 60_000)).toBe('base_3');
    expect(thenAfter(60_000)).toBe('base_2');
  });

  it('gives the same answer however far Spotlight’s clock runs from GitHub’s, since only lengths of time on one clock are compared', () => {
    const skewed = (skewMs: number) => {
      const started = new Date(at(4).getTime() + skewMs);
      const sentBack = new Date(at(15).getTime() + skewMs);

      return thenAfter(sentBack.getTime() - started.getTime());
    };

    expect(skewed(0)).toBe('base_3');
    expect(skewed(28 * 24 * 60 * 60_000)).toBe('base_3');
    expect(skewed(-28 * 24 * 60 * 60_000)).toBe('base_3');
  });

  it('is bounded by the branch’s next push alone when the run’s start is unknown', () => {
    expect(thenAfter(null)).toBe('base_4');
  });
});

describe('baseMovedUnder', () => {
  it('is true once the base’s work after the push changed a file the head changed', () => {
    expect(
      baseMovedUnder({
        changed: ['CHANGELOG.md', 'api/src/a.ts'],
        baseChangedAfterPush: ['docs/b.md', 'CHANGELOG.md'],
      }),
    ).toBe(true);
  });

  it('is false when the base’s later work touched none of the head’s files, or there was none', () => {
    expect(
      baseMovedUnder({
        changed: ['api/src/a.ts'],
        baseChangedAfterPush: ['docs/b.md'],
      }),
    ).toBe(false);
    expect(
      baseMovedUnder({ changed: ['api/src/a.ts'], baseChangedAfterPush: [] }),
    ).toBe(false);
  });
});
