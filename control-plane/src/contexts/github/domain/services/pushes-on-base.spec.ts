import { headsAgainstBase } from '@github/domain/services/pushes-on-base';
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
        LATER,
        null,
      ),
    ).toEqual([
      {
        head: 'head_1',
        baseTip: 'base_1',
        baseThen: 'base_2',
        baseAtStart: null,
      },
      {
        head: 'head_2',
        baseTip: 'base_2',
        baseThen: 'base_3',
        baseAtStart: null,
      },
    ]);
  });

  it('reads the base as it was when the head was sent back, though the branch never took another push', () => {
    expect(
      headsAgainstBase(
        ['head_1'],
        [{ id: 15, after: 'head_1', at: at(1) }],
        base,
        at(3),
        null,
      ),
    ).toEqual([
      {
        head: 'head_1',
        baseTip: 'base_1',
        baseThen: 'base_2',
        baseAtStart: null,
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
        LATER,
        null,
      ),
    ).toEqual([
      {
        head: 'head_1',
        baseTip: 'base_2',
        baseThen: 'base_2',
        baseAtStart: null,
      },
    ]);
  });

  it('reads nothing of a head GitHub never took a push of, or one older than the base pushes it knows', () => {
    expect(
      headsAgainstBase(
        ['gone', 'early'],
        [{ id: 5, after: 'early', at: at(0) }],
        base,
        LATER,
        null,
      ),
    ).toEqual([]);
  });
});

describe('the base when the run that pushed a head started', () => {
  const base = [
    { id: 20, after: 'base_2', at: at(2) },
    { id: 40, after: 'base_3', at: at(4) },
    { id: 60, after: 'merged', at: at(6) },
  ];
  const startingAt = (startedAt: Date | null) =>
    headsAgainstBase(
      ['head_1'],
      [
        { id: 30, after: 'head_1', at: at(3) },
        { id: 70, after: 'forced', at: at(7) },
      ],
      base,
      LATER,
      startedAt,
    )[0]?.baseAtStart;

  it('is the base’s tip at the start, and nothing when the listed pushes or the start do not say', () => {
    expect(startingAt(at(2))).toBe('base_2');
    expect(startingAt(at(1))).toBeNull();
    expect(startingAt(null)).toBeNull();
  });

  it('never reads base work after the head’s own push, however late the start reads, so a later merge or force-push changes nothing (R11-P3-30)', () => {
    expect(startingAt(at(5))).toBe('base_2');
    expect(startingAt(new Date(Date.UTC(2027, 0, 10)))).toBe('base_2');
  });
});
