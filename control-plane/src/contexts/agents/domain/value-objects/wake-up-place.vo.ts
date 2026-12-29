import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const WAKE_UP_PLACES = ['main', 'thread', 'private', 'outside'] as const;

export type WakeUpPlaceKind = (typeof WAKE_UP_PLACES)[number];

/** Internal: only the team wrote what woke it. External: text from anybody did, so the run may only read and propose. */
export type Trust = 'internal' | 'external';

/** Where a wake-up reaches people. */
export class WakeUpPlace {
  private constructor(
    readonly kind: WakeUpPlaceKind,
    // The chat of a thread or a private place, and the routine of an outside one.
    readonly reference: string | null,
    // Whose private chat it is.
    readonly person: UserId | null,
  ) {}

  static get main(): WakeUpPlace {
    return new WakeUpPlace('main', null, null);
  }

  static thread(chatId: string): WakeUpPlace {
    return new WakeUpPlace('thread', chatId, null);
  }

  static privateChat(chatId: string, person: UserId): WakeUpPlace {
    return new WakeUpPlace('private', chatId, person);
  }

  static outside(routineId: string): WakeUpPlace {
    return new WakeUpPlace('outside', routineId, null);
  }

  static rehydrate(stored: {
    kind: WakeUpPlaceKind;
    reference: string | null;
    personId: string | null;
  }): WakeUpPlace {
    if ((stored.kind === 'main') !== (stored.reference === null)) {
      throw new InconsistentStateError(
        'wake-up place',
        'names a chat or routine where it has none, or lacks the one it has',
      );
    }

    if ((stored.kind === 'private') !== (stored.personId !== null)) {
      throw new InconsistentStateError(
        'wake-up place',
        'names a person where it has none, or lacks the one it has',
      );
    }

    return new WakeUpPlace(
      stored.kind,
      stored.reference,
      stored.personId === null ? null : UserId.of(stored.personId),
    );
  }

  get key(): string {
    return this.reference === null
      ? this.kind
      : `${this.kind}:${this.reference}`;
  }

  get trust(): Trust {
    return this.kind === 'outside' ? 'external' : 'internal';
  }

  isSeenBy(viewer: UserId | null): boolean {
    return !this.person || (viewer !== null && this.person.equals(viewer));
  }

  equals(other: WakeUpPlace): boolean {
    return other instanceof WakeUpPlace && this.key === other.key;
  }
}
