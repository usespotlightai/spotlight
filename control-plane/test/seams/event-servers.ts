// Servers of Spotlight for the oracles of event delivery: each has the real outbox and the real delivery, on the outbox in memory.
import { AsyncLocalEffectScope } from '@platform/effects/async-local-effect-scope';
import { CauseCarrier } from '@platform/events/cause-carrier';
import { EventDelivery } from '@platform/events/event-delivery';
import { EventOutbox } from '@platform/events/event-outbox';
import { EventProjections } from '@platform/events/event-projections';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { type EventType, PayloadTypes } from '@platform/events/payload-types';
import { ChangeNotices } from '@platform/live/change-notices';
import type { LiveNotices } from '@platform/live/live-notices';
import type { WorkSignalling } from '@platform/signals/work-signalling';
import type { DomainEventSubscriber } from '@shared-kernel/application/ports/domain-event-subscriber.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';

import type { OutboxInMemory } from './outbox-in-memory';

export interface EventServer {
  readonly outbox: EventOutbox;
  readonly delivery: EventDelivery;
  // The process ends at once: it undoes what it had open and can do nothing more.
  readonly stop: () => void;
}

const logger = partial<LoggerPort>({
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
});

const telemetry = partial<TelemetryPort>({
  inSpan: (_name, _attributes, work) => work(),
  count: () => {},
});

export const eventServer = (
  database: OutboxInMemory,
  world: {
    readonly now: () => Date;
    readonly id: () => string;
    // The error reports that the people who run Spotlight get, by the subscriber.
    readonly reported: (source: string) => void;
  },
  knows: {
    readonly events: readonly EventType[];
    readonly subscribers: readonly DomainEventSubscriber[];
  },
): EventServer => {
  const connection = database.connection();
  const context = connection.context();
  const types = new PayloadTypes();
  types.register('oracle', knows.events);
  const subscribers = new EventSubscribers();
  subscribers.register(knows.subscribers);
  const clock = { now: world.now, sleep: async () => undefined };
  const causes = new CauseCarrier();
  const outbox = new EventOutbox(
    context,
    subscribers,
    types,
    new IntegrationEventMappers(),
    new EventProjections(),
    new ChangeNotices(),
    partial<LiveNotices>({ hold: async () => [], publish: () => {} }),
    partial<WorkSignalling>({ committed: () => {} }),
    { generate: world.id },
    clock,
    causes,
    logger,
    telemetry,
  );

  return {
    outbox,
    delivery: new EventDelivery(
      context,
      outbox,
      subscribers,
      clock,
      logger,
      causes,
      {
        report: (_error, about) => {
          if (!connection.isStopped) {
            world.reported(about.source);
          }
        },
      },
      telemetry,
      new AsyncLocalEffectScope(),
    ),
    stop: () => connection.stop(),
  };
};
