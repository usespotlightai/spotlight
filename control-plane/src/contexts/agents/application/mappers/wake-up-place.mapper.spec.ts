import type { WakeUpPlaceView } from '@agents/application/contracts/wake-up.contract';
import { WakeUpPlaceMapper } from '@agents/application/mappers/wake-up-place.mapper';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { describe, expect, it } from 'vitest';

const VIEWS: readonly WakeUpPlaceView[] = [
  { kind: 'main' },
  { kind: 'thread', chatId: 'chat_2' },
  { kind: 'private', chatId: 'chat_1', personId: 'ann' },
  { kind: 'outside', routineId: 'routine_1' },
  { kind: 'question', question: 'task_1:3' },
];

describe('WakeUpPlaceMapper', () => {
  it.each(VIEWS)('shows a place of kind $kind as it was asked for', (view) => {
    expect(WakeUpPlaceMapper.toView(WakeUpPlaceMapper.toPlace(view))).toEqual(
      view,
    );
  });

  it('refuses a stored question that names none', () => {
    expect(() =>
      WakeUpPlace.rehydrate({
        kind: 'question',
        reference: null,
        personId: null,
      }),
    ).toThrow('lacks the one it has');
  });
});
