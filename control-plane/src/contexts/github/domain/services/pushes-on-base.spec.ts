import {
  baseTipAt,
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
        LATER,
      ),
    ).toEqual([
      { head: 'head_1', baseTip: 'base_1', baseThen: 'base_2' },
      { head: 'head_2', baseTip: 'base_2', baseThen: 'base_3' },
    ]);
  });

  it('reads the base as it was when the head was sent back, though the branch never took another push', () => {
    expect(
      headsAgainstBase(
        ['head_1'],
        [{ id: 15, after: 'head_1', at: at(1) }],
        base,
        at(3),
      ),
    ).toEqual([{ head: 'head_1', baseTip: 'base_1', baseThen: 'base_2' }]);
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
      ),
    ).toEqual([{ head: 'head_1', baseTip: 'base_2', baseThen: 'base_2' }]);
  });

  it('reads nothing of a head GitHub never took a push of, or one older than the base pushes it knows', () => {
    expect(
      headsAgainstBase(
        ['gone', 'early'],
        [{ id: 5, after: 'early', at: at(0) }],
        base,
        LATER,
      ),
    ).toEqual([]);
  });
});

describe('baseTipAt', () => {
  const base = [
    { id: 40, after: 'base_3', at: at(4) },
    { id: 20, after: 'base_2', at: at(2) },
  ];

  it('reads the base’s tip when a run started, and nothing when the listed pushes or the start do not say (DDD audit)', () => {
    expect(baseTipAt(base, at(3))).toBe('base_2');
    expect(baseTipAt(base, at(4))).toBe('base_3');
    expect(baseTipAt(base, at(1))).toBeNull();
    expect(baseTipAt(base, null)).toBeNull();
  });
});
