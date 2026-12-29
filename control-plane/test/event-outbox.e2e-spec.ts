import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { DrizzleConfigurationAudit } from '@identity/infrastructure/persistence/drizzle/configuration-audit';
import { DrizzleOidcTrustUsage } from '@identity/infrastructure/persistence/drizzle/oidc-trust-usage';
import { configurationChange } from '@identity/infrastructure/persistence/drizzle/schemas/configuration-change.schema';
import { DrizzleSignupSurveys } from '@identity/infrastructure/persistence/drizzle/signup-surveys';
import { identityProjections } from '@identity/presentation/events/identity.projections';
import { AsyncLocalEffectScope } from '@platform/effects/async-local-effect-scope';
import { CauseCarrier } from '@platform/events/cause-carrier';
import { UnknownEventTypeError } from '@platform/events/event-codec';
import {
  EventDelivery,
  LEASE_MS,
  DEFAULT_RETRY,
} from '@platform/events/event-delivery';
import { EventDeliveryWorker } from '@platform/events/event-delivery.worker';
import { EventOutbox } from '@platform/events/event-outbox';
import { EventProjections } from '@platform/events/event-projections';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import {
  OUTBOX_RETENTION_MS,
  OutboxRetention,
} from '@platform/events/outbox-retention';
import { PayloadTypes } from '@platform/events/payload-types';
import { SHARED_KERNEL_PAYLOAD_TYPES } from '@platform/events/shared-kernel-payload-types';
import { ChangeNotices } from '@platform/live/change-notices';
import { InMemoryLiveFeed } from '@platform/live/in-memory-live-feed';
import { LiveNotices } from '@platform/live/live-notices';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  eventDelivery,
  eventOutbox,
} from '@platform/persistence/drizzle/schemas/event.schema';
import type { Leadership } from '@platform/redis/leadership';
import { InMemoryWorkSignals } from '@platform/signals/in-memory-work-signals';
import { WorkSignalMappers } from '@platform/signals/work-signal-mappers';
import { WorkSignalling } from '@platform/signals/work-signalling';
import { OtelTelemetry } from '@platform/telemetry/otel-telemetry';
import { OutboxGauges } from '@platform/telemetry/outbox-gauges';
import { LeftAtStopError } from '@shared-kernel/application/errors/left-at-stop.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { subscribing } from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { mapping } from '@shared-kernel/application/ports/integration-event-mapper.port';
import type { ConfigurationChanged } from '@shared-kernel/domain/events/configuration-changed';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import {
  actorFor,
  changeActorIn,
} from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

class Marker {
  private constructor(readonly value: string) {}

  static of(value: string): Marker {
    return new Marker(value);
  }
}

class Rang implements DomainEvent {
  readonly kind = 'bell.rang';
  readonly workspaceId = Marker.of('workspace-1');

  constructor(readonly marker: Marker) {}
}

class Reconfigured implements ConfigurationChanged {
  readonly kind = 'bell.reconfigured';

  constructor(readonly change: ConfigurationChange) {}
}

class Answered implements DomainEvent {
  readonly kind = 'bell.answered';

  constructor(readonly marker: Marker) {}
}

class Called implements DomainEvent {
  readonly kind = 'bell.called';

  constructor(readonly marker: Marker) {}
}

class Tolled implements DomainEvent {
  readonly kind = 'bell.tolled';

  constructor(readonly marker: Marker) {}
}

let database: TestDatabase;
let context: DrizzleContext;
let now = new Date();
const received: string[] = [];
let failing = 0;
const causation = new CauseCarrier();
const causes: unknown[] = [];
let callOut: (
  event: Called,
) => Promise<readonly DomainEvent[]> = async () => [];

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

const outboxWith = (
  more: (subscribers: EventSubscribers) => void = () => undefined,
) => {
  const types = new PayloadTypes();
  types.register('test', [
    Marker,
    Rang,
    Answered,
    Reconfigured,
    Called,
    Tolled,
  ]);
  types.register('shared-kernel', SHARED_KERNEL_PAYLOAD_TYPES);
  const subscribers = new EventSubscribers();
  subscribers.register([
    subscribing<Rang>('test.answer', ['bell.rang'], async (event) => {
      received.push(`rang ${event.marker.value}`);
      return [new Answered(event.marker)];
    }),
    subscribing<Answered>(
      'test.receive-answer',
      ['bell.answered'],
      async (event) => {
        received.push(`answered ${event.marker.value}`);
        causes.push(causation.current());
      },
    ),
    subscribing<{ kind: string; marker: string }>(
      'test.receive-published',
      ['bell.published-rang.v1'],
      async (event) => {
        received.push(`published ${typeof event.marker} ${event.marker}`);
      },
    ),
    subscribing<Called>(
      'test.call-out',
      ['bell.called'],
      (event) => callOut(event),
      { callsOut: true },
    ),
    subscribing<Rang>('test.flaky', ['bell.rang'], async (event) => {
      if (failing > 0) {
        failing -= 1;
        throw new Error('not yet');
      }
      received.push(`flaky ${event.marker.value}`);
    }),
  ]);
  more(subscribers);
  const mappers = new IntegrationEventMappers();
  mappers.register([
    mapping<Rang>('bell.rang', (event) => ({
      kind: 'bell.published-rang.v1',
      marker: event.marker.value,
    })),
  ]);
  const projections = new EventProjections();
  projections.register(
    identityProjections(
      new DrizzleConfigurationAudit(context),
      new DrizzleOidcTrustUsage(context),
      new DrizzleSignupSurveys(context),
    ),
  );
  const clock = partial<ClockPort>({ now: () => now });
  const outbox = new EventOutbox(
    context,
    subscribers,
    types,
    mappers,
    projections,
    new ChangeNotices(),
    new LiveNotices(
      new InMemoryLiveFeed(),
      {
        hold: async (notices) =>
          notices.map((notice, id) => ({ ...notice, id })),
        append: async (held) =>
          held.map((notice) => ({ ...notice, sequence: null })),
        appendLeft: async () => [],
        changes: async () => ({ head: 0, complete: false, notices: [] }),
        lastNumbered: async () => ({ notices: [], upTo: new Date(0) }),
        logs: async () => new Map(),
        prune: async () => 0,
      },
      logger,
    ),
    new WorkSignalling(
      new WorkSignalMappers(),
      new InMemoryWorkSignals(),
      logger,
    ),
    { generate: () => randomUUID() },
    clock,
    causation,
    logger,
    new OtelTelemetry(),
  );
  const reports = { report: vi.fn() };
  const delivery = new EventDelivery(
    context,
    outbox,
    subscribers,
    clock,
    logger,
    causation,
    reports,
    new OtelTelemetry(),
    new AsyncLocalEffectScope(),
  );

  return { outbox, delivery, reports };
};

beforeAll(async () => {
  database = await openDatabase('event_outbox');
  context = new DrizzleContext(database.db);
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the event outbox', () => {
  it('records nothing that a transaction rolled back', async () => {
    const { outbox, delivery } = outboxWith();

    await context
      .inTransaction(async () => {
        await outbox.record([new Rang(Marker.of('lost'))]);
        throw new Error('the command failed');
      })
      .catch(() => undefined);
    await delivery.processDue('contexts');

    expect(received).toEqual([]);
  });

  it('records who changed configuration in the same transaction as the change, and never apart from it', async () => {
    const { outbox } = outboxWith();
    const changedBy = (key: string) =>
      new Reconfigured(
        ConfigurationChange.updated(
          { resource: 'team', id: `team-${key}`, key },
          changeActorIn('ws_audited', actorFor('user_audited')),
        ),
      );

    await context
      .inTransaction(async () => {
        await outbox.record([changedBy('lost')]);
        throw new Error('the command failed');
      })
      .catch(() => undefined);
    await outbox.record([changedBy('recorded')]);

    expect(
      await database.db
        .select({
          key: configurationChange.key,
          actor: configurationChange.actor,
          userId: configurationChange.userId,
          client: configurationChange.client,
        })
        .from(configurationChange)
        .where(eq(configurationChange.workspaceId, 'ws_audited')),
    ).toEqual([
      {
        key: 'recorded',
        actor: 'person',
        userId: 'user_audited',
        client: 'web',
      },
    ]);
  });

  it('delivers what was recorded to every subscriber, and what they raise in turn', async () => {
    const { outbox, delivery } = outboxWith();

    await outbox.record([new Rang(Marker.of('one'))]);
    await delivery.processDue('contexts');

    expect(received).toEqual(
      expect.arrayContaining(['rang one', 'answered one', 'flaky one']),
    );
    expect(received).toHaveLength(4);
  });

  it('carries the cause an event was recorded in to what its subscribers raise', async () => {
    causes.length = 0;
    const { outbox, delivery } = outboxWith();
    const cause = { links: [{ key: 'hook:bell' }], depth: 1 };

    await causation.runWith(cause, () =>
      outbox.record([new Rang(Marker.of('caused'))]),
    );
    await delivery.processDue('contexts');

    expect(causes).toEqual([cause]);
    expect(
      (
        await database.db.select({ cause: eventOutbox.cause }).from(eventOutbox)
      ).filter((each) => each.cause !== null),
    ).toEqual([{ cause }, { cause }, { cause }]);
  });

  it('publishes what other contexts may receive as plain data, beside the domain event', async () => {
    received.length = 0;
    const { outbox, delivery } = outboxWith();

    await outbox.record([new Rang(Marker.of('plain'))]);
    await delivery.processDue('contexts');

    expect(received).toContain('published string plain');
  });

  it('retries a failing subscriber later, without troubling the others', async () => {
    received.length = 0;
    failing = 1;
    const { outbox, delivery } = outboxWith();

    await outbox.record([new Rang(Marker.of('two'))]);
    await delivery.processDue('contexts');

    expect(received).not.toContain('flaky two');
    expect(received).toContain('rang two');

    now = new Date(now.getTime() + 60_000);
    await delivery.processDue('contexts');

    expect(received).toContain('flaky two');
  });

  it('dead-letters the delivery to a subscriber that keeps failing, and reports only the last failure', async () => {
    failing = DEFAULT_RETRY.maxAttempts + 5;
    const { outbox, delivery, reports } = outboxWith();

    await outbox.record([new Rang(Marker.of('three'))]);

    for (
      let attempt = 0;
      attempt < DEFAULT_RETRY.maxAttempts + 2;
      attempt += 1
    ) {
      await delivery.processDue('contexts');
      now = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    }

    const rows = await database.db
      .select()
      .from(eventDelivery)
      .where(eq(eventDelivery.subscriber, 'test.flaky'));
    const deadLettered = rows.filter((each) => each.deadLetteredAt !== null);

    expect(deadLettered).toHaveLength(1);
    expect(deadLettered[0]?.attempts).toBe(DEFAULT_RETRY.maxAttempts);
    expect(deadLettered[0]?.lastError).toBe('not yet');
    expect(reports.report).toHaveBeenCalledExactlyOnceWith(
      new Error('not yet'),
      expect.objectContaining({
        source: 'test.flaky',
        workspaceId: 'workspace-1',
      }),
    );
    failing = 0;
  });

  it('goes on past an event whose payload the migration to json emptied, and dead-letters its deliveries', async () => {
    received.length = 0;
    failing = 0;
    const { outbox, delivery, reports } = outboxWith();
    const migration = await readFile(
      join(__dirname, '..', 'drizzle', '20261225182553_json_from_outside.sql'),
      'utf8',
    );
    await outbox.record([new Rang(Marker.of('emptied'))]);
    await database.db.execute(sql`
      alter table effect alter column result set data type jsonb;
      alter table event_outbox alter column payload set data type jsonb;
      alter table hook_firing alter column event set data type jsonb;
      alter table inbound_delivery alter column body set data type jsonb;
      alter table tool_use alter column inputs set data type jsonb;
    `);
    // Its text takes 547 MB.
    const [{ id }] = await database.db
      .update(eventOutbox)
      .set({
        payload: sql`jsonb_build_object('numbers', (select jsonb_agg(1e308) from generate_series(1, 1760000)))`,
      })
      .where(
        and(
          eq(eventOutbox.kind, 'bell.rang'),
          sql`${eventOutbox.payload}::text like '%"emptied"%'`,
        ),
      )
      .returning({ id: eventOutbox.id });
    await database.db.execute(sql.raw(migration));
    // Due after the emptied one.
    now = new Date(now.getTime() + 1);
    await outbox.record([new Rang(Marker.of('behind'))]);

    await delivery.processDue('contexts');

    expect(received).toEqual(
      expect.arrayContaining(['rang behind', 'flaky behind']),
    );
    expect(received).not.toContain('rang emptied');

    for (let attempt = 1; attempt < DEFAULT_RETRY.maxAttempts; attempt += 1) {
      now = new Date(now.getTime() + 2 * 60 * 60 * 1000);
      await delivery.processDue('contexts');
    }

    const deliveries = await database.db
      .select()
      .from(eventDelivery)
      .where(eq(eventDelivery.eventId, id));

    expect(deliveries.map((each) => each.subscriber).sort()).toEqual([
      'test.answer',
      'test.flaky',
    ]);
    for (const each of deliveries) {
      expect(each).toMatchObject({
        attempts: DEFAULT_RETRY.maxAttempts,
        deliveredAt: null,
        lastError: 'An encoded event decodes to no event',
      });
      expect(each.deadLetteredAt).not.toBeNull();
    }
    expect(reports.report).toHaveBeenCalledTimes(2);
  }, 60_000);

  describe('a subscriber that calls out', () => {
    const deliveryOf = async (eventId: string) => {
      const row = firstOf(
        await database.db
          .select()
          .from(eventDelivery)
          .where(eq(eventDelivery.eventId, eventId)),
      );

      return row;
    };

    const calledIds = async () =>
      (
        await database.db
          .select({ id: eventOutbox.id })
          .from(eventOutbox)
          .where(eq(eventOutbox.kind, 'bell.called'))
      ).map((each) => each.id);

    const calledIn = async (marker: string) => {
      const { outbox, delivery } = outboxWith();
      const before = new Set(await calledIds());
      await outbox.record([new Called(Marker.of(marker))]);
      const eventId =
        (await calledIds()).find((each) => !before.has(each)) ?? '';

      return { delivery, eventId };
    };

    it('calls out with no transaction open, under a lease, and records what it raises once it settles', async () => {
      received.length = 0;
      const seen: { transacting: boolean; dueAt: Date | null }[] = [];
      const { delivery, eventId } = await calledIn('four');
      callOut = async (event) => {
        seen.push({
          transacting: context.transacting,
          dueAt: (await deliveryOf(eventId))?.dueAt ?? null,
        });

        return [new Answered(event.marker)];
      };

      await delivery.processDue('contexts');

      expect(seen).toEqual([
        {
          transacting: false,
          dueAt: new Date(now.getTime() + LEASE_MS),
        },
      ]);
      expect((await deliveryOf(eventId))?.deliveredAt).not.toBeNull();
      expect(received).toContain('answered four');
    });

    it('is taken over by another instance once its lease ended, and what the first raises late counts for nothing', async () => {
      received.length = 0;
      let calls = 0;
      const { delivery, eventId } = await calledIn('five');
      const other = outboxWith().delivery;
      callOut = async (event) => {
        calls += 1;

        if (calls === 1) {
          now = new Date(now.getTime() + LEASE_MS + 1_000);
          await other.processDue('contexts');
        }

        return [new Answered(Marker.of(`${event.marker.value} ${calls}`))];
      };

      await delivery.processDue('contexts');
      await other.processDue('contexts');

      expect(calls).toBe(2);
      expect((await deliveryOf(eventId))?.attempts).toBe(1);
      expect(
        received.filter((each) => each.startsWith('answered five')),
      ).toEqual(['answered five 2']);
    });

    it('does not settle a delivery whose lease another instance took over', async () => {
      received.length = 0;
      const { delivery, eventId } = await calledIn('six');
      callOut = async (event) => {
        await database.db
          .update(eventDelivery)
          .set({ dueAt: new Date(now.getTime() + 2 * LEASE_MS) })
          .where(eq(eventDelivery.eventId, eventId));

        return [new Answered(event.marker)];
      };

      await delivery.processDue('contexts');

      expect((await deliveryOf(eventId))?.deliveredAt).toBeNull();
      expect(received).not.toContain('answered six');
    });

    it('retries a failed call after its backoff, and only then delivers it', async () => {
      let failures = 1;
      const { delivery, eventId } = await calledIn('seven');
      callOut = async () => {
        if (failures > 0) {
          failures -= 1;
          throw new Error('the service did not answer');
        }

        return [];
      };

      await delivery.processDue('contexts');

      expect(await deliveryOf(eventId)).toMatchObject({
        attempts: 1,
        deliveredAt: null,
        lastError: 'the service did not answer',
      });

      now = new Date(now.getTime() + 60_000);
      await delivery.processDue('contexts');

      expect((await deliveryOf(eventId))?.deliveredAt).not.toBeNull();
    });
  });
});

describe('a stop in the middle of a batch', () => {
  const gate = () => {
    let open = (): void => undefined;
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });

    return { open, opened };
  };

  const tolledDeliveries = async (subscriber: string) =>
    database.db
      .select({
        attempts: eventDelivery.attempts,
        dueAt: eventDelivery.dueAt,
        deliveredAt: eventDelivery.deliveredAt,
        deadLetteredAt: eventDelivery.deadLetteredAt,
        lastError: eventDelivery.lastError,
      })
      .from(eventDelivery)
      .where(eq(eventDelivery.subscriber, subscriber));

  it.each([
    { how: 'in its transaction', callsOut: false },
    { how: 'under a lease', callsOut: true },
  ])(
    'finishes the delivery it handles $how, begins no other, and leaves the rest to the next start',
    async ({ callsOut }) => {
      const subscriber = `test.toll-${callsOut}`;
      const markers = ['a', 'b', 'c'];
      const tolled: string[] = [];
      const begun = gate();
      const held = gate();
      const started = () => {
        const { outbox, delivery } = outboxWith((subscribers) =>
          subscribers.register([
            subscribing<Tolled>(
              subscriber,
              ['bell.tolled'],
              async (event) => {
                tolled.push(event.marker.value);
                begun.open();
                await held.opened;
              },
              { callsOut },
            ),
          ]),
        );

        return {
          outbox,
          worker: new EventDeliveryWorker(delivery, outbox, logger),
        };
      };
      const first = started();
      await first.outbox.record(
        markers.map((each) => new Tolled(Marker.of(each))),
      );

      const ticking = first.worker.tick();
      await begun.opened;
      const stopping = first.worker.onModuleDestroy();
      held.open();
      await Promise.all([stopping, ticking]);

      const stopped = await tolledDeliveries(subscriber);
      const untouched = {
        attempts: 0,
        dueAt: now,
        deliveredAt: null,
        deadLetteredAt: null,
        lastError: null,
      };

      expect(tolled).toHaveLength(1);
      expect(stopped.filter((each) => each.deliveredAt !== null)).toHaveLength(
        1,
      );
      expect(stopped.filter((each) => each.deliveredAt === null)).toEqual([
        untouched,
        untouched,
      ]);

      await started().worker.tick();

      expect([...tolled].sort()).toEqual(markers);
      expect(
        (await tolledDeliveries(subscriber)).map((each) => ({
          attempts: each.attempts,
          delivered: each.deliveredAt !== null,
        })),
      ).toEqual(markers.map(() => ({ attempts: 1, delivered: true })));
    },
  );
});

describe('a subscriber that leaves its work at a stop', () => {
  it('keeps the delivery it left and the rest of the batch due, with no attempt, for the next start', async () => {
    const subscriber = 'test.toll-left-halfway';
    const markers = ['a', 'b', 'c'];
    const begun: string[] = [];
    const finished: string[] = [];
    let ringing = (): void => undefined;
    const rung = new Promise<void>((resolve) => {
      ringing = resolve;
    });
    const started = () => {
      const { outbox, delivery } = outboxWith((subscribers) =>
        subscribers.register([
          subscribing<Tolled>(
            subscriber,
            ['bell.tolled'],
            async (event, _record, stopping) => {
              begun.push(event.marker.value);
              ringing();

              // The first toll ends only at the stop.
              if (begun.length === 1) {
                await new Promise((resolve) =>
                  stopping?.addEventListener('abort', resolve),
                );
              }

              if (stopping?.aborted) {
                throw new LeftAtStopError();
              }

              finished.push(event.marker.value);
            },
            { callsOut: true },
          ),
        ]),
      );

      return {
        outbox,
        worker: new EventDeliveryWorker(delivery, outbox, logger),
      };
    };
    const deliveries = () =>
      database.db
        .select({
          attempts: eventDelivery.attempts,
          dueAt: eventDelivery.dueAt,
          deliveredAt: eventDelivery.deliveredAt,
          deadLetteredAt: eventDelivery.deadLetteredAt,
          lastError: eventDelivery.lastError,
        })
        .from(eventDelivery)
        .where(eq(eventDelivery.subscriber, subscriber));
    const first = started();
    await first.outbox.record(
      markers.map((each) => new Tolled(Marker.of(each))),
    );

    const ticking = first.worker.tick();
    await rung;
    await Promise.all([first.worker.onModuleDestroy(), ticking]);

    expect(begun).toHaveLength(1);
    expect(finished).toEqual([]);
    expect(await deliveries()).toEqual(
      markers.map(() => ({
        attempts: 0,
        dueAt: now,
        deliveredAt: null,
        deadLetteredAt: null,
        lastError: null,
      })),
    );

    await started().worker.tick();

    expect([...finished].sort()).toEqual(markers);
    expect(
      (await deliveries()).map((each) => ({
        attempts: each.attempts,
        delivered: each.deliveredAt !== null,
      })),
    ).toEqual(markers.map(() => ({ attempts: 1, delivered: true })));
  });
});

describe('the rows the event outbox keeps', () => {
  const kindsRecorded = async (kinds: readonly string[]) =>
    (
      await database.db
        .select({ kind: eventOutbox.kind })
        .from(eventOutbox)
        .where(inArray(eventOutbox.kind, [...kinds]))
    ).map((each) => each.kind);

  it('keeps no row for an event nobody hears, but still projects it', async () => {
    const { outbox } = outboxWith();

    await outbox.record([
      new Reconfigured(
        ConfigurationChange.updated(
          { resource: 'team', id: 'team-unheard', key: 'unheard' },
          changeActorIn('ws_unheard', actorFor('user_unheard')),
        ),
      ),
    ]);

    expect(await kindsRecorded(['bell.reconfigured'])).toEqual([]);
    expect(
      await database.db
        .select({ key: configurationChange.key })
        .from(configurationChange)
        .where(eq(configurationChange.workspaceId, 'ws_unheard')),
    ).toEqual([{ key: 'unheard' }]);
  });

  it('keeps a row for an event that is heard or published', async () => {
    const { outbox } = outboxWith();
    const before = (
      await kindsRecorded(['bell.rang', 'bell.published-rang.v1'])
    ).length;

    await outbox.record([new Rang(Marker.of('kept'))]);

    expect(
      (await kindsRecorded(['bell.rang', 'bell.published-rang.v1'])).length,
    ).toBe(before + 2);
  });

  it('deletes delivered events after a week, and keeps pending ones and the dead letters that a registered subscriber still hears', async () => {
    const at = new Date('2026-11-01T00:00:00.000Z');
    const old = new Date(at.getTime() - OUTBOX_RETENTION_MS - 1);
    const recent = new Date(at.getTime() - OUTBOX_RETENTION_MS + 60_000);
    const event = async (
      recordedAt: Date,
      deliveries: {
        deliveredAt: Date | null;
        deadLetteredAt: Date | null;
        subscriber?: string;
      }[],
      subscriber = 'test.retained',
      kind = 'bell.retained',
    ) => {
      const id = randomUUID();
      await database.db.insert(eventOutbox).values({
        id,
        kind,
        payload: { kind },
        recordedAt,
      });
      for (const [index, each] of deliveries.entries()) {
        await database.db.insert(eventDelivery).values({
          eventId: id,
          subscriber: `${subscriber}-${index}`,
          dueAt: recordedAt,
          ...each,
        });
      }
      return id;
    };
    const delivered = { deliveredAt: old, deadLetteredAt: null };
    const pending = { deliveredAt: null, deadLetteredAt: null };
    const deadLettered = { deliveredAt: null, deadLetteredAt: old };

    const oldDelivered = await event(old, [delivered, delivered]);
    const oldPartly = await event(old, [delivered, pending]);
    const oldDead = await event(old, [deadLettered]);
    const oldDeadOfGone = await event(old, [deadLettered], 'test.gone');
    const deadOfGone = { ...deadLettered, subscriber: 'test.gone-0' };
    const oldDeadOfGoneAndPending = await event(old, [
      deadOfGone,
      { ...pending, subscriber: 'test.retained-1' },
    ]);
    const oldDeadOfGoneAndOfRegistered = await event(old, [
      deadOfGone,
      { ...deadLettered, subscriber: 'test.retained-0' },
    ]);
    const oldDeadOfUnheardKind = await event(
      old,
      [deadLettered],
      'test.retained',
      'bell.unheard',
    );
    const recentDelivered = await event(recent, [delivered]);
    const registered = new EventSubscribers();
    registered.register([
      subscribing('test.retained-0', ['bell.retained'], async () => []),
      subscribing('test.retained-1', ['bell.retained'], async () => []),
    ]);

    const deleted = await new OutboxRetention(
      context,
      partial<ClockPort>({ now: () => at }),
      registered,
    ).sweep();

    const left = (
      await database.db
        .select({ id: eventOutbox.id })
        .from(eventOutbox)
        .where(eq(eventOutbox.kind, 'bell.retained'))
    ).map((each) => each.id);

    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(left).not.toContain(oldDelivered);
    expect(left).not.toContain(oldDeadOfGone);
    expect(
      await database.db
        .select({ id: eventOutbox.id })
        .from(eventOutbox)
        .where(eq(eventOutbox.id, oldDeadOfUnheardKind)),
    ).toEqual([]);
    expect(left).toEqual(
      expect.arrayContaining([
        oldPartly,
        oldDead,
        oldDeadOfGoneAndPending,
        oldDeadOfGoneAndOfRegistered,
        recentDelivered,
      ]),
    );
    expect(
      await database.db
        .select({ subscriber: eventDelivery.subscriber })
        .from(eventDelivery)
        .where(eq(eventDelivery.eventId, oldDelivered)),
    ).toEqual([]);
  });

  it('queues again only the dead letters of the subscriber since the time, of the kinds it still hears', async () => {
    const since = new Date('2026-11-02T00:00:00.000Z');
    const queuedAt = new Date('2026-11-03T00:00:00.000Z');
    const row = async (
      kind: string,
      recordedAt: Date,
      subscriber: string,
      state: { deliveredAt: Date | null; deadLetteredAt: Date | null },
    ) => {
      const id = randomUUID();
      await database.db
        .insert(eventOutbox)
        .values({ id, kind, payload: { kind }, recordedAt });
      await database.db.insert(eventDelivery).values({
        eventId: id,
        subscriber,
        attempts: 8,
        dueAt: recordedAt,
        ...state,
      });
      return id;
    };
    const after = new Date(since.getTime() + 60_000);
    const dead = { deliveredAt: null, deadLetteredAt: after };
    const queued = await row('bell.kept', after, 'test.redeliver', dead);
    const untouched = [
      await row(
        'bell.kept',
        new Date(since.getTime() - 1),
        'test.redeliver',
        dead,
      ),
      await row('bell.dropped', after, 'test.redeliver', dead),
      await row('bell.kept', after, 'test.other', dead),
      await row('bell.kept', after, 'test.redeliver', {
        deliveredAt: after,
        deadLetteredAt: null,
      }),
      await row('bell.kept', after, 'test.redeliver', {
        deliveredAt: null,
        deadLetteredAt: null,
      }),
    ];
    const registered = new EventSubscribers();
    registered.register([
      subscribing('test.redeliver', ['bell.kept'], async () => []),
      subscribing('test.other', ['bell.kept'], async () => []),
    ]);
    const { outbox } = outboxWith();
    const redelivery = new EventDelivery(
      context,
      outbox,
      registered,
      partial<ClockPort>({ now: () => queuedAt }),
      logger,
      causation,
      { report: vi.fn() },
      new OtelTelemetry(),
      new AsyncLocalEffectScope(),
    );
    const stateOf = async (eventId: string) =>
      (
        await database.db
          .select({
            attempts: eventDelivery.attempts,
            dueAt: eventDelivery.dueAt,
            deadLetteredAt: eventDelivery.deadLetteredAt,
            deliveredAt: eventDelivery.deliveredAt,
          })
          .from(eventDelivery)
          .where(eq(eventDelivery.eventId, eventId))
      )[0];
    const before = await Promise.all(untouched.map(stateOf));

    expect(await redelivery.redeliver('test.redeliver', since)).toEqual({
      queued: 1,
      truncated: false,
    });
    expect(await stateOf(queued)).toEqual({
      attempts: 0,
      dueAt: queuedAt,
      deadLetteredAt: null,
      deliveredAt: null,
    });
    expect(await Promise.all(untouched.map(stateOf))).toEqual(before);
  });

  it('queues again the dead letters of every subscriber it registers, up to the limit', async () => {
    const since = new Date('2026-11-05T00:00:00.000Z');
    const after = new Date(since.getTime() + 60_000);
    const ids = {
      first: randomUUID(),
      second: randomUUID(),
      third: randomUUID(),
      unregistered: randomUUID(),
    };
    await deliveryRow(ids.first, 'bell.every', after, 'test.every-0');
    await deliveryRow(ids.second, 'bell.every', after, 'test.every-1');
    await deliveryRow(ids.third, 'bell.every', after, 'test.every-1');
    await deliveryRow(ids.unregistered, 'bell.every', after, 'test.every-gone');
    const registered = new EventSubscribers();
    registered.register([
      subscribing('test.every-0', ['bell.every'], async () => []),
      subscribing('test.every-1', ['bell.every'], async () => []),
    ]);
    const { outbox } = outboxWith();
    const redelivery = new EventDelivery(
      context,
      outbox,
      registered,
      partial<ClockPort>({ now: () => after }),
      logger,
      causation,
      { report: vi.fn() },
      new OtelTelemetry(),
      new AsyncLocalEffectScope(),
    );
    const dead = async () =>
      (
        await database.db
          .select({ id: eventDelivery.eventId })
          .from(eventDelivery)
          .where(
            and(
              inArray(eventDelivery.eventId, Object.values(ids)),
              isNotNull(eventDelivery.deadLetteredAt),
            ),
          )
      )
        .map((each) => each.id)
        .sort();

    expect(await redelivery.redeliverEvery(since, 2)).toEqual({
      queued: 2,
      truncated: true,
    });
    expect(await redelivery.redeliverEvery(since, 2)).toEqual({
      queued: 1,
      truncated: false,
    });
    expect(await dead()).toEqual([ids.unregistered]);
  });

  const deliveryRow = async (
    id: string,
    kind: string,
    recordedAt: Date,
    subscriber: string,
  ) => {
    await database.db
      .insert(eventOutbox)
      .values({ id, kind, payload: { kind }, recordedAt });
    await database.db.insert(eventDelivery).values({
      eventId: id,
      subscriber,
      attempts: 8,
      dueAt: recordedAt,
      deliveredAt: null,
      deadLetteredAt: recordedAt,
    });
  };

  const keptIds = async (ids: readonly string[]) =>
    (
      await database.db
        .select({ id: eventOutbox.id })
        .from(eventOutbox)
        .where(inArray(eventOutbox.id, [...ids]))
    )
      .map((each) => each.id)
      .sort();

  it('keeps an event whose dead letter another instance queues again while the sweep deletes', async () => {
    const at = new Date('2001-01-10T00:00:00.000Z');
    const old = new Date('2001-01-01T00:00:00.000Z');
    const id = randomUUID();
    await deliveryRow(id, 'bell.raced', old, 'test.raced');
    const elsewhere = new EventSubscribers();
    elsewhere.register([
      subscribing('test.raced', ['bell.raced'], async () => []),
    ]);
    const { outbox } = outboxWith();
    const redelivery = new EventDelivery(
      context,
      outbox,
      elsewhere,
      partial<ClockPort>({ now: () => new Date() }),
      logger,
      causation,
      { report: vi.fn() },
      new OtelTelemetry(),
      new AsyncLocalEffectScope(),
    );
    let queuedUncommitted = () => undefined as void;
    const uncommitted = new Promise<void>((resolve) => {
      queuedUncommitted = resolve;
    });
    let commit = () => undefined as void;
    const committing = new Promise<void>((resolve) => {
      commit = resolve;
    });
    // The other instance queues the dead letter again in a transaction that stays open while this instance sweeps.
    const redelivering = context.inTransaction(async () => {
      const queued = await redelivery.redeliver('test.raced', old);
      queuedUncommitted();
      await committing;
      return queued;
    });
    await uncommitted;

    let swept = false;
    const sweeping = new OutboxRetention(
      context,
      partial<ClockPort>({ now: () => at }),
      new EventSubscribers(),
    )
      .sweep()
      .then((deleted) => {
        swept = true;
        return deleted;
      });
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(swept).toBe(false);

    commit();

    expect(await redelivering).toEqual({ queued: 1, truncated: false });
    expect(await sweeping).toBe(0);
    expect(await keptIds([id])).toEqual([id]);
    expect(
      await database.db
        .select({
          attempts: eventDelivery.attempts,
          deadLetteredAt: eventDelivery.deadLetteredAt,
        })
        .from(eventDelivery)
        .where(eq(eventDelivery.eventId, id)),
    ).toEqual([{ attempts: 0, deadLetteredAt: null }]);

    await database.db.delete(eventOutbox).where(eq(eventOutbox.id, id));
  });

  it('deletes an old event whose open deliveries belong to subscribers nobody registers, but keeps one a subscriber here still hears', async () => {
    const at = new Date('2002-01-10T00:00:00.000Z');
    const old = new Date('2002-01-01T00:00:00.000Z');
    const abandoned = randomUUID();
    const heard = randomUUID();
    for (const [id, subscriber] of [
      [abandoned, 'test.removed'],
      [heard, 'test.here'],
    ] as const) {
      await database.db.insert(eventOutbox).values({
        id,
        kind: 'bell.abandoned',
        payload: { kind: 'bell.abandoned' },
        recordedAt: old,
      });
      await database.db.insert(eventDelivery).values({
        eventId: id,
        subscriber,
        dueAt: old,
      });
    }
    const here = new EventSubscribers();
    here.register([
      subscribing('test.here', ['bell.abandoned'], async () => []),
    ]);

    expect(
      await new OutboxRetention(
        context,
        partial<ClockPort>({ now: () => at }),
        here,
      ).sweep(),
    ).toBe(1);
    expect(await keptIds([abandoned, heard])).toEqual([heard]);

    await database.db.delete(eventOutbox).where(eq(eventOutbox.id, heard));
  });

  it('goes on after the dead letters it keeps in the next sweep, and starts again once it reached the end', async () => {
    const at = new Date('1990-01-10T00:00:00.000Z');
    const old = new Date('1990-01-01T00:00:00.000Z');
    const idOf = (n: number) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const [u0, h1, h2, u1, u2] = [0, 1, 2, 3, 4].map(idOf);
    await deliveryRow(h1, 'bell.cursor', old, 'test.cursor');
    await deliveryRow(h2, 'bell.cursor', old, 'test.cursor');
    await deliveryRow(u1, 'bell.cursor', old, 'test.cursor-gone');
    await deliveryRow(u2, 'bell.cursor', old, 'test.cursor-gone');
    const registered = new EventSubscribers();
    registered.register([
      subscribing('test.cursor', ['bell.cursor'], async () => []),
    ]);
    const retention = new OutboxRetention(
      context,
      partial<ClockPort>({ now: () => at }),
      registered,
      { batch: 2, batches: 1 },
    );
    const all = [u0, h1, h2, u1, u2];

    expect(await retention.sweep()).toBe(0);
    expect(await keptIds(all)).toEqual([h1, h2, u1, u2]);
    expect(await retention.sweep()).toBe(2);
    expect(await keptIds(all)).toEqual([h1, h2]);

    await deliveryRow(u0, 'bell.cursor', old, 'test.cursor-gone');

    expect(await retention.sweep()).toBe(0);
    expect(await retention.sweep()).toBe(1);
    expect(await keptIds(all)).toEqual([h1, h2]);

    await database.db.delete(eventOutbox).where(inArray(eventOutbox.id, all));
  });
});

describe('the lanes of event delivery', () => {
  it('delivers to the other subscribers while a sink waits for a slow receiver', async () => {
    let release = () => undefined as void;
    const holding = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sunk: string[] = [];
    const { outbox, delivery } = outboxWith((subscribers) =>
      subscribers.registerSink({
        subscriber: subscribing<{ kind: string; marker: string }>(
          'test.sink',
          [],
          async (event) => {
            await holding;
            sunk.push(event.marker);
          },
          { callsOut: true },
        ),
        prefixes: ['bell.'],
        retry: null,
      }),
    );

    await outbox.record([new Rang(Marker.of('lane'))]);

    const sinking = delivery.processDue('sinks');

    await delivery.processDue('contexts');

    expect(received).toContain('rang lane');
    expect(sunk).toEqual([]);

    release();
    await sinking;

    expect(sunk).toEqual(['lane']);
  });

  it('leaves a delivery that only a newer instance can handle to that instance', async () => {
    const id = randomUUID();
    const recordedAt = new Date(now.getTime() - 60_000);
    await database.db.insert(eventOutbox).values({
      id,
      kind: 'bell.newer',
      payload: { kind: 'bell.newer' },
      recordedAt,
    });
    await database.db.insert(eventDelivery).values({
      eventId: id,
      subscriber: 'test.newer',
      dueAt: recordedAt,
    });
    const heard: string[] = [];
    const { outbox } = outboxWith();
    const instance = (subscribers: EventSubscribers) =>
      new EventDelivery(
        context,
        outbox,
        subscribers,
        partial<ClockPort>({ now: () => now }),
        logger,
        causation,
        { report: vi.fn() },
        new OtelTelemetry(),
        new AsyncLocalEffectScope(),
      );
    const older = new EventSubscribers();
    older.register([subscribing('test.older', ['bell.newer'], async () => [])]);
    const newer = new EventSubscribers();
    newer.register([
      subscribing('test.newer', ['bell.newer'], async () => {
        heard.push(id);
      }),
    ]);
    const rowOf = async () =>
      firstOf(
        await database.db
          .select({
            attempts: eventDelivery.attempts,
            deliveredAt: eventDelivery.deliveredAt,
            deadLetteredAt: eventDelivery.deadLetteredAt,
          })
          .from(eventDelivery)
          .where(eq(eventDelivery.eventId, id)),
      );

    await instance(older).processDue('contexts');

    expect(await rowOf()).toEqual({
      attempts: 0,
      deliveredAt: null,
      deadLetteredAt: null,
    });

    await instance(newer).processDue('contexts');

    expect(heard).toEqual([id]);
    expect(await rowOf()).toMatchObject({ attempts: 1, deadLetteredAt: null });
    expect((await rowOf())?.deliveredAt).not.toBeNull();
  });

  const pendingRow = async (kind: string, subscriber: string) => {
    const id = randomUUID();
    const recordedAt = new Date(now.getTime() - 60_000);
    await database.db
      .insert(eventOutbox)
      .values({ id, kind, payload: { kind }, recordedAt });
    await database.db.insert(eventDelivery).values({
      eventId: id,
      subscriber,
      dueAt: recordedAt,
    });
    return id;
  };

  const stateOf = async (id: string) =>
    firstOf(
      await database.db
        .select({
          attempts: eventDelivery.attempts,
          delivered: sql<boolean>`${eventDelivery.deliveredAt} is not null`,
          deadLettered: sql<boolean>`${eventDelivery.deadLetteredAt} is not null`,
        })
        .from(eventDelivery)
        .where(eq(eventDelivery.eventId, id)),
    );

  const instanceWith = (subscribers: EventSubscribers) =>
    new EventDelivery(
      context,
      outboxWith().outbox,
      subscribers,
      partial<ClockPort>({ now: () => now }),
      logger,
      causation,
      { report: vi.fn() },
      new OtelTelemetry(),
      new AsyncLocalEffectScope(),
    );

  it('leaves a new kind of an existing subscriber to the instance that hears it', async () => {
    const id = await pendingRow('bell.added', 'test.widened');
    const heard: string[] = [];
    const older = new EventSubscribers();
    older.register([
      subscribing('test.widened', ['bell.kept'], async () => []),
    ]);
    const newer = new EventSubscribers();
    newer.register([
      subscribing('test.widened', ['bell.kept', 'bell.added'], async () => {
        heard.push(id);
      }),
    ]);

    await instanceWith(older).processDue('contexts');

    expect(await stateOf(id)).toEqual({
      attempts: 0,
      delivered: false,
      deadLettered: false,
    });

    await instanceWith(newer).processDue('contexts');

    expect(heard).toEqual([id]);
    expect(await stateOf(id)).toEqual({
      attempts: 1,
      delivered: true,
      deadLettered: false,
    });
  });

  it('leaves an integration event of a context that a sink names only on a newer instance to that instance', async () => {
    const id = await pendingRow('bellwide.rang.v1', 'test.widened-sink');
    const sunk: string[] = [];
    const sinkWith = (prefixes: readonly string[]) => {
      const subscribers = new EventSubscribers();
      subscribers.registerSink({
        subscriber: subscribing('test.widened-sink', [], async () => {
          sunk.push(id);
        }),
        prefixes,
        retry: null,
      });
      return instanceWith(subscribers);
    };

    await sinkWith(['bellnarrow.']).processDue('sinks');

    expect(sunk).toEqual([]);
    expect(await stateOf(id)).toEqual({
      attempts: 0,
      delivered: false,
      deadLettered: false,
    });

    await sinkWith(['bellnarrow.', 'bellwide.']).processDue('sinks');

    expect(sunk).toEqual([id]);
    expect((await stateOf(id))?.delivered).toBe(true);
  });

  it('counts in the gauges of a lane only the deliveries that a subscriber of the lane hears', async () => {
    const gone = await pendingRow('bell.gauge', 'test.gauge-gone');
    const webhook = await pendingRow(
      'identity.workspace-created.v1',
      'platform.send-event-webhook',
    );
    const here = new EventSubscribers();
    here.register([subscribing('test.gauge', ['bell.gauge'], async () => [])]);
    const gauges = new OutboxGauges(
      database.db,
      partial<ClockPort>({ now: () => now }),
      partial<Leadership>({ held: () => true }),
      here,
    );
    const read = async (
      gauge: 'spotlight.outbox.due' | 'spotlight.outbox.awaiting_newer',
    ) =>
      Object.fromEntries(
        (await gauges.read())[gauge].map((each) => [
          Object.entries(each.attributes ?? {})
            .map(([key, value]) => `${key}=${value}`)
            .join(),
          each.value,
        ]),
      );

    const due = () => read('spotlight.outbox.due');
    const awaitingNewer = () => read('spotlight.outbox.awaiting_newer');
    const before = await due();

    expect(before['spotlight.delivery.lane=contexts']).toBe(0);
    expect(before['spotlight.delivery.lane=sinks']).toBe(0);
    expect(before['spotlight.delivery.unheard=true']).toBeGreaterThanOrEqual(2);

    const heard = await pendingRow('bell.gauge', 'test.gauge');

    expect((await due())['spotlight.delivery.lane=contexts']).toBe(1);
    expect((await awaitingNewer())['spotlight.delivery.lane=contexts']).toBe(0);

    await database.db
      .update(eventDelivery)
      .set({ lastError: new UnknownEventTypeError('bell.Tone').message })
      .where(eq(eventDelivery.eventId, heard));

    expect((await awaitingNewer())['spotlight.delivery.lane=contexts']).toBe(1);

    await database.db
      .delete(eventOutbox)
      .where(inArray(eventOutbox.id, [gone, webhook, heard]));
  });
});
