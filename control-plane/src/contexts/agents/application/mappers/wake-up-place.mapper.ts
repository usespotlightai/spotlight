import type {
  RoutinePlaceView,
  WakeUpPlaceView,
} from '@agents/application/contracts/wake-up.contract';
import {
  type RoutinePlace,
  WakeUpPlace,
} from '@agents/domain/value-objects/wake-up-place.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

type Of<Place extends WakeUpPlace> = Pick<
  Place,
  'kind' | 'reference' | 'person'
>;

const toRoutinePlace = (view: RoutinePlaceView): RoutinePlace => {
  switch (view.kind) {
    case 'main':
      return WakeUpPlace.main;
    case 'private':
      return WakeUpPlace.privateChat(view.chatId, UserId.of(view.personId));
    case 'outside':
      return WakeUpPlace.outside(view.routineId);
  }
};

const toRoutineView = ({
  kind,
  reference,
  person,
}: Of<RoutinePlace>): RoutinePlaceView => {
  if (reference === null) {
    return { kind: 'main' };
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
};

export const WakeUpPlaceMapper = {
  toRoutinePlace,

  toPlace(view: WakeUpPlaceView): WakeUpPlace {
    if (view.kind === 'thread') {
      return WakeUpPlace.thread(view.chatId);
    }

    return view.kind === 'question'
      ? WakeUpPlace.question(view.question)
      : toRoutinePlace(view);
  },

  toRoutineView,

  toView({ kind, reference, person }: Of<WakeUpPlace>): WakeUpPlaceView {
    if (kind !== 'thread' && kind !== 'question') {
      return toRoutineView({ kind, reference, person });
    }

    if (reference === null) {
      throw new InconsistentStateError(
        'wake-up place',
        'names no thread or question',
      );
    }

    return kind === 'thread'
      ? { kind, chatId: reference }
      : { kind, question: reference };
  },
};
