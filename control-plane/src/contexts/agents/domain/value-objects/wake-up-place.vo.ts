import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const WAKE_UP_PLACES = [
  'main',
  'thread',
  'private',
  'outside',
  'question',
] as const;

/** Where what a routine starts can go. */
export const ROUTINE_PLACES = [
  'main',
  'private',
  'outside',
] as const satisfies readonly WakeUpPlaceKind[];

type RoutinePlaceKind = (typeof ROUTINE_PLACES)[number];

export type WakeUpPlaceKind = (typeof WAKE_UP_PLACES)[number];

/** Internal: only the team wrote what woke it. External: text from anybody did, so the run may only read and propose. */
export type Trust = 'internal' | 'external';

/** Where a wake-up reaches people. */
export class WakeUpPlace<Kind extends WakeUpPlaceKind = WakeUpPlaceKind> {
  private constructor(
    readonly kind: Kind,
    // The chat of a thread or a private place, the routine of an outside one, and which question of which task it is.
    readonly reference: string | null,
    // Whose private chat it is.
    readonly person: UserId | null,
  ) {}

  static get main(): WakeUpPlace<'main'> {
    return new WakeUpPlace('main', null, null);
  }

  static thread(chatId: string): WakeUpPlace<'thread'> {
    return new WakeUpPlace('thread', chatId, null);
  }

  static privateChat(chatId: string, person: UserId): WakeUpPlace<'private'> {
    return new WakeUpPlace('private', chatId, person);
  }

  static outside(routineId: string): WakeUpPlace<'outside'> {
    return new WakeUpPlace('outside', routineId, null);
  }

  /** Each question of a task has a place of its own, so that nothing about anything else joins what waits there. */
  static question(question: string): WakeUpPlace<'question'> {
    return new WakeUpPlace('question', question, null);
  }

  static rehydrate<Stored extends WakeUpPlaceKind>(stored: {
    kind: Stored;
    reference: string | null;
    personId: string | null;
  }): WakeUpPlace<Stored> {
    if ((stored.kind === 'main') !== (stored.reference === null)) {
      throw new InconsistentStateError(
        'wake-up place',
        'names a chat, routine or question where it has none, or lacks the one it has',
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

/** The place of a routine. What is planned in a thread works in the main chat, and only a task has questions. */
export type RoutinePlace = WakeUpPlace<RoutinePlaceKind>;
