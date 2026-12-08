import { leftOutOf } from '@replays/domain/services/left-out-runs';
import { describe, expect, it } from 'vitest';

describe('the recent runs a replay set left out (R10-2)', () => {
  it('counts each reason once, the commonest first, with its description', () => {
    expect(
      leftOutOf([
        { unreplayableReason: 'task-gone', reason: 'Its task was deleted.' },
        { unreplayableReason: null, reason: null },
        { unreplayableReason: 'asked-a-person', reason: 'It asked a person.' },
        { unreplayableReason: 'asked-a-person', reason: 'It asked a person.' },
      ]),
    ).toEqual([
      {
        unreplayableReason: 'asked-a-person',
        reason: 'It asked a person.',
        runs: 2,
      },
      {
        unreplayableReason: 'task-gone',
        reason: 'Its task was deleted.',
        runs: 1,
      },
    ]);
  });

  it('says a run cannot be replayed when it came with no description', () => {
    expect(
      leftOutOf([{ unreplayableReason: 'cannot-start', reason: null }]),
    ).toEqual([
      {
        unreplayableReason: 'cannot-start',
        reason: 'Spotlight cannot replay it.',
        runs: 1,
      },
    ]);
  });

  it('finds none among replayable runs', () => {
    expect(leftOutOf([{ unreplayableReason: null, reason: null }])).toEqual([]);
  });
});
