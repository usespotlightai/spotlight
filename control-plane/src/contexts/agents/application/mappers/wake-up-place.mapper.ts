import type { WakeUpPlaceView } from '@agents/application/contracts/wake-up.contract';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const WakeUpPlaceMapper = {
  toPlace(view: WakeUpPlaceView): WakeUpPlace {
    switch (view.kind) {
      case 'main':
        return WakeUpPlace.main;
      case 'thread':
        return WakeUpPlace.thread(view.chatId);
      case 'private':
        return WakeUpPlace.privateChat(view.chatId, UserId.of(view.personId));
      case 'outside':
        return WakeUpPlace.outside(view.routineId);
    }
  },

  toView({ kind, reference, person }: WakeUpPlace): WakeUpPlaceView {
    if (reference === null) {
      return { kind: 'main' };
    }

    if (kind === 'thread') {
      return { kind, chatId: reference };
    }

    if (kind === 'outside') {
      return { kind, routineId: reference };
    }

    if (!person) {
      throw new InconsistentStateError(
        'wake-up place',
        'is a private chat of nobody',
      );
    }

    return { kind: 'private', chatId: reference, personId: person.value };
  },
};
