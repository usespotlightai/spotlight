import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

// The outbox record of the event that a subscriber gets: its id and when the outbox recorded it.
export interface OutboxRecord {
  readonly id: string;
  readonly recordedAt: Date;
}

export interface DomainEventSubscriber {
  readonly name: string;

  readonly kinds: readonly string[];

  readonly callsOut: boolean;

  /** Only a subscriber that calls out gets `stopping`, which aborts once the process is about to end. A subscriber that then leaves its work halfway throws a LeftAtStopError: the event is delivered again later, with no attempt counted. What it stored before stays stored, so the next delivery must find what is left to do. */
  handle(
    event: DomainEvent,
    record: OutboxRecord,
    stopping?: AbortSignal,
  ): Promise<readonly DomainEvent[]>;

  /** Only for a subscriber that calls out: undoes what waits for the event, once `handle` failed on the last attempt. An event that cannot be read undoes nothing. It runs in the transaction that dead-letters the delivery, so it must not call out. When it fails, nothing is dead-lettered, and the event is delivered again once the lease ends. */
  onDeadLetter?(event: DomainEvent): Promise<void>;
}

type Delivering<E extends DomainEvent> =
  | { readonly callsOut: boolean; readonly onDeadLetter?: never }
  | {
      readonly callsOut: true;
      readonly onDeadLetter: (event: E) => Promise<void>;
    };

export const subscribing = <E extends DomainEvent>(
  name: string,
  kinds: readonly string[],
  handle: (
    event: E,
    record: OutboxRecord,
    stopping?: AbortSignal,
  ) => Promise<unknown>,
  { callsOut, onDeadLetter }: Delivering<E> = { callsOut: false },
): DomainEventSubscriber => ({
  name,
  kinds,
  callsOut,
  handle: async (event, record, stopping) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const raised = await handle(event as E, record, stopping);

    return Array.isArray(raised) ? (raised as readonly DomainEvent[]) : [];
  },
  ...(onDeadLetter && {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    onDeadLetter: (event: DomainEvent) => onDeadLetter(event as E),
  }),
});
