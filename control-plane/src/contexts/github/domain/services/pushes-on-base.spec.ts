import { headsAgainstBase } from '@github/domain/services/pushes-on-base';
import { describe, expect, it } from 'vitest';

describe('headsAgainstBase', () => {
  const base = [
    { id: 10, after: 'base_1' },
    { id: 20, after: 'base_2' },
    { id: 40, after: 'base_3' },
  ];

  it('reads the base tip of the push that left the branch at a head, and whether the base moved before the next', () => {
    expect(
      headsAgainstBase(
        ['head_1', 'head_2'],
        [
          { id: 15, after: 'head_1' },
          { id: 30, after: 'head_2' },
          { id: 50, after: 'head_3' },
        ],
        base,
      ),
    ).toEqual([
      { head: 'head_1', baseTip: 'base_1', baseMovedSince: true },
      { head: 'head_2', baseTip: 'base_2', baseMovedSince: true },
    ]);
  });

  it('says the base stood still when the branch pushed again first', () => {
    expect(
      headsAgainstBase(
        ['head_1'],
        [
          { id: 21, after: 'head_1' },
          { id: 25, after: 'head_2' },
        ],
        base,
      ),
    ).toEqual([{ head: 'head_1', baseTip: 'base_2', baseMovedSince: false }]);
  });

  it('reads nothing of a head GitHub never took a push of, or one older than the base pushes it knows', () => {
    expect(
      headsAgainstBase(['gone', 'early'], [{ id: 5, after: 'early' }], base),
    ).toEqual([]);
  });
});
