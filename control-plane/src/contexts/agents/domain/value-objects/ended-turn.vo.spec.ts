import { EndedTurn } from '@agents/domain/value-objects/ended-turn.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type {
  WakeUpResult,
  WakeUpState,
} from '@agents/domain/value-objects/wake-up-state';
import { describe, expect, it } from 'vitest';

const woken = (...states: readonly (WakeUpState | WakeUpResult)[]) =>
  EndedTurn.upToOpen(
    states.map((state, at) => ({
      id: WakeUpId.of(`wake_${at}`),
      ...(state === 'quiet' || state === 'spoke' || state === 'failed'
        ? { state: 'ended' as const, outcome: state }
        : { state, outcome: null }),
    })),
  ).map(({ wakeUp, result }) => [wakeUp.value, result]);

describe('EndedTurn', () => {
  it('is how each wake-up ended, and a failure when its run or conversation got lost', () => {
    expect(woken('quiet', 'spoke', 'failed', 'lapsed', 'cancelled')).toEqual([
      ['wake_0', 'quiet'],
      ['wake_1', 'spoke'],
      ['wake_2', 'failed'],
      ['wake_3', 'failed'],
      ['wake_4', 'failed'],
    ]);
  });

  it('is none for a refused wake-up, and none after one that is still open', () => {
    expect(woken('refused', 'quiet')).toEqual([['wake_1', 'quiet']]);

    for (const open of ['waiting', 'admitted', 'started'] as const) {
      expect(woken('failed', open, 'failed')).toEqual([['wake_0', 'failed']]);
    }
  });
});
