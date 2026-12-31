import { AsyncLocalEffectScope } from '@platform/effects/async-local-effect-scope';
import { CauseCarrier } from '@platform/events/cause-carrier';
import { EventCodec } from '@platform/events/event-codec';
import {
  EventDelivery,
  LEASE_MS,
  LEASE_RENEWAL_MS,
  LONGEST_LEASE_MS,
  DEFAULT_RETRY,
} from '@platform/events/event-delivery';
import type { EventOutbox } from '@platform/events/event-outbox';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { PayloadTypes } from '@platform/events/payload-types';
import { buildLogging } from '@platform/logging/logger.config';
import type { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { LeftAtStopError } from '@shared-kernel/application/errors/left-at-stop.error';
import { subscribing } from '@shared-kernel/application/ports/domain-event-subscriber.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Retry } from '@shared-kernel/domain/value-objects/retry.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-01T09:00:00.000Z');

const thenable = (result: unknown): unknown => {
  const chained: unknown = new Proxy(() => undefined, {
    get: (_target, key) =>
      key === 'then'
        ? (resolve: (value: unknown) => void) => resolve(result)
        : () => chained,
  });

  return chained;
};

const datesIn = (node: unknown, seen = new Set<unknown>()): Date[] => {
  if (node instanceof Date) {
    return [node];
  }

  if (typeof node !== 'object' || node === null || seen.has(node)) {
    return [];
  }

  seen.add(node);

  return Object.values(node).flatMap((each) => datesIn(each, seen));
};

class FakeContext {
  readonly steps: string[] = [];
  readonly updates: Record<string, unknown>[] = [];
  failingUpdates = 0;
  failingUpdateAt: number | null = null;
  failingUpdatesFrom = 0;
  readonly leasesGuarded: Date[] = [];
  settledElsewhere = false;
  kind = 'bell.rang';
  subscriber = 'test.door';
  private committed: (() => void)[] = [];
  claimable = true;

  constructor(private readonly attempts: number) {}

  get db(): DrizzleContext['db'] {
    return partial<DrizzleContext['db']>({
      select: partial<DrizzleContext['db']['select']>(() => {
        this.steps.push('claim');
        const due = this.claimable
          ? [
              {
                eventId: 'event_1',
                subscriber: this.subscriber,
                attempts: this.attempts,
                kind: this.kind,
                payload: {},
                cause: null,
                traceparent: null,
                recordedAt: NOW,
              },
            ]
          : [];
        this.claimable = false;

        return thenable(due);
      }),
      update: partial<DrizzleContext['db']['update']>(() => ({
        set: (values: Record<string, unknown>) => ({
          where: (condition: unknown) => {
            this.leasesGuarded.push(...datesIn(condition));
            const written = async () => {
              if (this.failingUpdateAt === this.updates.length) {
                this.failingUpdateAt = null;
                this.steps.push('update failed');
                throw new Error('connection terminated');
              }
              if (
                this.failingUpdates > 0 &&
                this.updates.length >= this.failingUpdatesFrom
              ) {
                this.failingUpdates -= 1;
                this.steps.push('update failed');
                throw new Error('connection terminated');
              }
              if (this.settledElsewhere && this.updates.length > 0) {
                this.steps.push('update matched nothing');
                return [];
              }
              this.steps.push('update');
              this.updates.push(values);
              return [{ eventId: 'event_1' }];
            };

            const rows = written();

            return Object.assign(rows, { returning: () => rows });
          },
        }),
      })),
    });
  }

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    this.steps.push('begin');
    this.committed = [];
    const result = await work();
    this.steps.push('commit');

    for (const each of this.committed) {
      each();
    }

    return result;
  }

  async inSavepoint<T>(work: () => Promise<T>): Promise<T> {
    this.steps.push('savepoint');

    try {
      const result = await work();
      this.steps.push('release savepoint');
      return result;
    } catch (error) {
      this.steps.push('rollback to savepoint');
      throw error;
    }
  }

  afterCommit(then: () => void): void {
    this.committed.push(then);
  }
}

const effectScope = new AsyncLocalEffectScope();

const delivering = (
  handle: (
    event: unknown,
    record?: unknown,
    stopping?: AbortSignal,
  ) => Promise<void>,
  attempts = 0,
  options: Parameters<typeof subscribing>[3] = { callsOut: false },
  clock = { now: () => NOW },
  retry: Retry | null = null,
  decode: EventOutbox['decode'] = () => partial<DomainEvent>({}),
) => {
  const context = new FakeContext(attempts);
  const subscribers = new EventSubscribers();
  // A sink hears only integration events.
  context.kind = retry ? 'bell.rang.v1' : 'bell.rang';
  const subscriber = subscribing('test.door', [context.kind], handle, options);

  // Only a sink sets its own retry.
  if (retry) {
    subscribers.registerSink({ subscriber, prefixes: [], retry });
  } else {
    subscribers.register([subscriber]);
  }

  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(() => context.steps.push('logged')),
  };
  const reports = { report: vi.fn() };
  const telemetry = {
    inSpan: <T>(_name: string, _attributes: unknown, work: () => Promise<T>) =>
      work(),
    count: vi.fn(),
  } satisfies Partial<TelemetryPort>;
  const delivery = new EventDelivery(
    partial<DrizzleContext>(context),
    partial<EventOutbox>({
      decode,
      record: async () => undefined,
    }),
    subscribers,
    { now: () => clock.now(), sleep: async () => undefined },
    logger,
    new CauseCarrier(),
    reports,
    partial<TelemetryPort>(telemetry),
    effectScope,
  );

  return { delivery, context, logger, reports, telemetry };
};

describe('EventDelivery', () => {
  it('runs a subscriber in the effect scope of its delivery, so an effect it has happens once however often the delivery runs', async () => {
    const scopes: (string | null)[] = [];
    const { delivery } = delivering(async () => {
      scopes.push(effectScope.current());
    });

    await delivery.processDue('contexts');

    expect(scopes).toEqual(['event:event_1:test.door']);
    expect(effectScope.current()).toBeNull();
  });

  it('records a delivery in the transaction that claimed it, after the subscriber handled it in a savepoint', async () => {
    const { delivery, context } = delivering(async () => undefined);

    expect(await delivery.processDue('contexts')).toBe(1);
    expect(context.steps.slice(0, 6)).toEqual([
      'begin',
      'claim',
      'savepoint',
      'release savepoint',
      'update',
      'commit',
    ]);
    expect(context.updates).toEqual([{ deliveredAt: NOW, attempts: 1 }]);
  });

  it('records a failed delivery and its backoff in the transaction that claimed it, so no other control plane takes it before', async () => {
    const { delivery, context } = delivering(async () => {
      throw new Error('nobody home');
    }, 2);

    expect(await delivery.processDue('contexts')).toBe(1);
    expect(context.steps.slice(0, 7)).toEqual([
      'begin',
      'claim',
      'savepoint',
      'rollback to savepoint',
      'update',
      'commit',
      'logged',
    ]);
    expect(context.updates).toEqual([
      {
        attempts: 3,
        lastError: 'nobody home',
        dueAt: new Date(NOW.getTime() + 8000),
        deadLetteredAt: null,
      },
    ]);
  });

  it('records and logs the subscriber’s failure, not the database’s, when writing it in the claiming transaction fails', async () => {
    const { delivery, context, logger } = delivering(async () => {
      throw new Error('nobody home');
    });
    context.failingUpdates = 1;

    await delivery.processDue('contexts');

    expect(context.updates).toEqual([
      expect.objectContaining({ attempts: 1, lastError: 'nobody home' }),
    ]);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ err: new Error('nobody home'), attempts: 1 }),
      'Delivering a domain event',
    );
  });

  it('logs the subscriber’s failure even when no transaction can record it', async () => {
    const { delivery, context, logger } = delivering(async () => {
      throw new Error('nobody home');
    });
    context.failingUpdates = 2;

    await expect(delivery.processDue('contexts')).rejects.toThrow(
      'connection terminated',
    );
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ err: new Error('nobody home') }),
      'Delivering a domain event',
    );
  });

  it.each([
    [
      'an error whose message is no text',
      Object.assign(new Error('nobody home'), { message: { code: 7 } }),
      '[object Object]',
    ],
    [
      'something that has no text at all',
      Object.create(null),
      'An error that cannot be read',
    ],
    [
      'an error whose message throws when it is read',
      Object.defineProperty(new Error('nobody home'), 'message', {
        get: () => {
          throw new Error('no message');
        },
      }),
      'An error that cannot be read',
    ],
    ['a symbol', Symbol('nobody home'), 'Symbol(nobody home)'],
  ])(
    'records a failed attempt also when the subscriber throws %s, so the deliveries after it still run',
    async (_name, thrown: unknown, reason) => {
      const { delivery, context } = delivering(async () => {
        throw thrown;
      });

      expect(await delivery.processDue('contexts')).toBe(1);
      expect(context.updates).toEqual([
        expect.objectContaining({ attempts: 1, lastError: reason }),
      ]);
    },
  );

  it('dead-letters the delivery in the same transaction on the last attempt, and reports it once it committed', async () => {
    const { delivery, context, reports } = delivering(async () => {
      throw new Error('nobody home');
    }, DEFAULT_RETRY.maxAttempts - 1);

    await delivery.processDue('contexts');

    expect(context.updates).toEqual([
      expect.objectContaining({
        attempts: DEFAULT_RETRY.maxAttempts,
        deadLetteredAt: NOW,
      }),
    ]);
    expect(reports.report).toHaveBeenCalledExactlyOnceWith(
      new Error('nobody home'),
      { source: 'test.door' },
    );
  });

  it('counts and reports nothing when another instance settled the delivery before the fallback wrote it', async () => {
    const { delivery, context, logger, reports, telemetry } = delivering(
      async () => {
        throw new Error('nobody home');
      },
      DEFAULT_RETRY.maxAttempts - 1,
    );
    context.failingUpdates = 1;
    context.settledElsewhere = true;
    context.updates.push({ deliveredAt: NOW });

    await delivery.processDue('contexts');

    expect(logger.error).not.toHaveBeenCalled();
    expect(reports.report).not.toHaveBeenCalled();
    expect(telemetry.count).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ err: new Error('nobody home') }),
      'Another instance settled this domain event delivery first',
    );
  });

  describe('an event that this instance cannot read', () => {
    const codec = new EventCodec(new PayloadTypes());
    const ofUnknownType = () =>
      codec.decode({ $type: 'work.Vanished', kind: 'bell.rang' });
    const reading = (
      decode: EventOutbox['decode'],
      { callsOut = false, afterMs = 0, attempts = 0 } = {},
    ) =>
      delivering(
        async () => undefined,
        attempts,
        { callsOut },
        { now: () => new Date(NOW.getTime() + afterMs) },
        null,
        decode,
      );
    const DAY_MS = 24 * 60 * 60 * 1000;

    it.each([false, true])(
      'waits half a minute, and counts no try, when it does not know a type in the event (calls out: %s)',
      async (callsOut) => {
        const { delivery, context, logger, reports } = reading(ofUnknownType, {
          callsOut,
          afterMs: DAY_MS - 1,
          attempts: DEFAULT_RETRY.maxAttempts - 1,
        });

        expect(await delivery.processDue('contexts')).toBe(1);
        expect(context.updates[context.updates.length - 1]).toEqual({
          lastError: 'No event type is registered as work.Vanished',
          dueAt: new Date(NOW.getTime() + DAY_MS - 1 + 30_000),
        });
        expect(reports.report).not.toHaveBeenCalled();
        expect(logger.error).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ eventId: 'event_1' }),
          'A domain event delivery waits for an instance that knows its types',
        );
      },
    );

    it('says once an hour that the delivery waits', async () => {
      let now = NOW;
      const { delivery, context, logger } = delivering(
        async () => undefined,
        0,
        { callsOut: false },
        { now: () => now },
        null,
        ofUnknownType,
      );
      const lookAfter = async (minutes: number) => {
        now = new Date(NOW.getTime() + minutes * 60_000);
        context.claimable = true;
        await delivery.processDue('contexts');

        return logger.warn.mock.calls.length;
      };

      expect(await lookAfter(0)).toBe(1);
      expect(await lookAfter(1)).toBe(1);
      expect(await lookAfter(59)).toBe(1);
      expect(await lookAfter(60)).toBe(2);
      expect(await lookAfter(119)).toBe(2);
      expect(await lookAfter(120)).toBe(3);
    });

    it('counts a try for an unknown type once the event is a day old', async () => {
      const { delivery, context, reports } = reading(ofUnknownType, {
        afterMs: DAY_MS,
        attempts: DEFAULT_RETRY.maxAttempts - 1,
      });

      await delivery.processDue('contexts');

      expect(context.updates).toEqual([
        expect.objectContaining({
          attempts: DEFAULT_RETRY.maxAttempts,
          deadLetteredAt: new Date(NOW.getTime() + DAY_MS),
        }),
      ]);
      expect(reports.report).toHaveBeenCalledOnce();
    });

    it('counts a try for an event that is broken in another way', async () => {
      const { delivery, context } = reading(() => codec.decode({ who: 'ada' }));

      await delivery.processDue('contexts');

      expect(context.updates).toEqual([
        expect.objectContaining({
          attempts: 1,
          lastError: 'An encoded event decodes to no event',
        }),
      ]);
    });
  });

  it.each([
    ['a frozen error', () => Object.freeze(new Error('nobody home'))],
    [
      'an error whose stack cannot be read',
      () =>
        Object.defineProperty(new Error('nobody home'), 'stack', {
          enumerable: true,
          get: () => {
            throw new Error('no stack');
          },
        }),
    ],
    [
      'a revoked proxy',
      () => {
        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();
        return proxy;
      },
    ],
  ])(
    'reports, logs and counts a delivery that it gives up after %s, with the real log',
    async (_name, thrown) => {
      const lines: string[] = [];
      const { httpLogger } = buildLogging(
        { NODE_ENV: 'test', LOG_LEVEL: 'info' },
        { write: (line: string) => lines.push(line) },
      );
      const real = httpLogger.logger;
      const { delivery, logger, reports, telemetry } = delivering(async () => {
        const error: unknown = thrown();
        throw error;
      }, DEFAULT_RETRY.maxAttempts - 1);
      logger.error.mockImplementation((...line: unknown[]) => {
        Reflect.apply(real.error, real, line);
        return 0;
      });

      expect(await delivery.processDue('contexts')).toBe(1);

      expect(reports.report).toHaveBeenCalledOnce();
      expect(telemetry.count).toHaveBeenCalledExactlyOnceWith(
        'spotlight.outbox.deliveries',
        expect.objectContaining({
          'spotlight.delivery.outcome': 'dead_lettered',
        }),
      );
      expect(lines.join('')).toContain(
        'Dead-lettering a domain event delivery',
      );
    },
  );

  it('gives the subscriber the outbox record of the event', async () => {
    const handle = vi.fn(async () => undefined);
    const { delivery } = delivering(handle);

    await delivery.processDue('contexts');

    expect(handle).toHaveBeenCalledExactlyOnceWith(
      {},
      { id: 'event_1', recordedAt: NOW },
      undefined,
    );
  });

  it('claims nothing in a lane where this instance registers no subscriber', async () => {
    const { delivery, context } = delivering(async () => undefined);

    expect(await delivery.processDue('sinks')).toBe(0);
    expect(context.steps).toEqual(['begin', 'commit']);
  });

  describe('with the retry of a sink', () => {
    const CALLS_IN = { callsOut: false };
    const NOON = { now: () => NOW };
    const RETRY = Retry.backoff({
      maxAttempts: 24,
      initialDelayMs: 2_000,
      maxDelayMs: 60 * 60 * 1000,
    });
    const failing = async () => {
      throw new Error('nobody home');
    };

    it('waits 2^attempts seconds, but never longer than the longest backoff', async () => {
      const early = delivering(failing, 2, CALLS_IN, NOON, RETRY);
      const late = delivering(failing, 20, CALLS_IN, NOON, RETRY);

      await early.delivery.processDue('sinks');
      await late.delivery.processDue('sinks');

      expect(early.context.updates).toEqual([
        expect.objectContaining({
          attempts: 3,
          dueAt: new Date(NOW.getTime() + 8000),
          deadLetteredAt: null,
        }),
      ]);
      expect(late.context.updates).toEqual([
        expect.objectContaining({
          attempts: 21,
          dueAt: new Date(NOW.getTime() + RETRY.maxDelayMs),
          deadLetteredAt: null,
        }),
      ]);
    });

    it('tries after the default attempts, and dead-letters only after its own', async () => {
      const retried = delivering(
        failing,
        DEFAULT_RETRY.maxAttempts - 1,
        CALLS_IN,
        NOON,
        RETRY,
      );
      const deadLettered = delivering(
        failing,
        RETRY.maxAttempts - 1,
        CALLS_IN,
        NOON,
        RETRY,
      );

      await retried.delivery.processDue('sinks');
      await deadLettered.delivery.processDue('sinks');

      expect(retried.context.updates).toEqual([
        expect.objectContaining({ deadLetteredAt: null }),
      ]);
      expect(retried.reports.report).not.toHaveBeenCalled();
      expect(deadLettered.context.updates).toEqual([
        expect.objectContaining({
          attempts: RETRY.maxAttempts,
          deadLetteredAt: NOW,
        }),
      ]);
      expect(deadLettered.reports.report).toHaveBeenCalledOnce();
    });
  });

  describe('to a subscriber that calls out', () => {
    const CALLS_OUT = { callsOut: true };
    const LEASED = { dueAt: new Date(NOW.getTime() + LEASE_MS) };

    it('leases the delivery in a transaction of its own, calls out with none open, and records it in another', async () => {
      const { delivery, context, telemetry } = delivering(
        async () => {
          context.steps.push('called out');
        },
        0,
        CALLS_OUT,
      );

      expect(await delivery.processDue('contexts')).toBe(1);
      expect(context.steps.slice(0, 8)).toEqual([
        'begin',
        'claim',
        'update',
        'commit',
        'called out',
        'begin',
        'update',
        'commit',
      ]);
      expect(context.updates).toEqual([
        LEASED,
        { deliveredAt: NOW, attempts: 1 },
      ]);
      expect(telemetry.count).toHaveBeenCalledWith(
        'spotlight.outbox.deliveries',
        expect.objectContaining({ 'spotlight.delivery.outcome': 'delivered' }),
      );
    });

    it('renews the lease while the call takes longer, and records it under the renewed lease', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      let now = NOW;
      const later = new Date(NOW.getTime() + LEASE_RENEWAL_MS);
      const { delivery, context } = delivering(
        async () => {
          now = later;
          await vi.advanceTimersByTimeAsync(LEASE_RENEWAL_MS);
        },
        0,
        CALLS_OUT,
        { now: () => now },
      );

      await delivery.processDue('contexts');
      vi.useRealTimers();

      expect(context.updates).toEqual([
        LEASED,
        { dueAt: new Date(later.getTime() + LEASE_MS) },
        { deliveredAt: later, attempts: 1 },
      ]);
      expect(context.leasesGuarded).toEqual([
        LEASED.dueAt,
        new Date(later.getTime() + LEASE_MS),
      ]);
    });

    it('stops renewing a lease it has held for the longest a lease is held', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      let now = NOW;
      const { delivery, context } = delivering(
        async () => {
          now = new Date(NOW.getTime() + LONGEST_LEASE_MS);
          await vi.advanceTimersByTimeAsync(3 * LEASE_RENEWAL_MS);
        },
        0,
        CALLS_OUT,
        { now: () => now },
      );

      await delivery.processDue('contexts');
      vi.useRealTimers();

      expect(
        context.updates.filter(
          (each) => 'dueAt' in each && !('attempts' in each),
        ),
      ).toEqual([LEASED]);
    });

    it('records a failed call and its backoff once it failed', async () => {
      const { delivery, context, logger } = delivering(
        async () => {
          throw new Error('nobody home');
        },
        2,
        CALLS_OUT,
      );

      await delivery.processDue('contexts');

      expect(context.updates).toEqual([
        LEASED,
        {
          attempts: 3,
          lastError: 'nobody home',
          dueAt: new Date(NOW.getTime() + 8000),
          deadLetteredAt: null,
        },
      ]);
      expect(logger.error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ err: new Error('nobody home'), attempts: 3 }),
        'Delivering a domain event',
      );
    });

    it('dead-letters a call that fails on the last attempt, and reports it', async () => {
      const { delivery, reports } = delivering(
        async () => {
          throw new Error('nobody home');
        },
        DEFAULT_RETRY.maxAttempts - 1,
        CALLS_OUT,
      );

      await delivery.processDue('contexts');

      expect(reports.report).toHaveBeenCalledExactlyOnceWith(
        new Error('nobody home'),
        { source: 'test.door' },
      );
    });

    describe('with something to undo once its last attempt failed', () => {
      const failing = (
        onDeadLetter: (event: DomainEvent) => Promise<void>,
        attempts = DEFAULT_RETRY.maxAttempts - 1,
        decode?: EventOutbox['decode'],
      ) =>
        delivering(
          async () => {
            throw new Error('nobody home');
          },
          attempts,
          { callsOut: true, onDeadLetter },
          undefined,
          null,
          decode,
        );

      it('undoes it in the transaction that dead-letters the delivery', async () => {
        const steps: string[] = [];
        const { delivery, context } = failing(async () => {
          steps.push(...context.steps);
        });

        await delivery.processDue('contexts');

        expect(steps.slice(-2)).toEqual(['begin', 'update']);
        expect(context.updates).toEqual([
          LEASED,
          expect.objectContaining({ deadLetteredAt: NOW }),
        ]);
      });

      it('undoes nothing while attempts are left', async () => {
        const onDeadLetter = vi.fn(async () => undefined);
        const { delivery } = failing(
          onDeadLetter,
          DEFAULT_RETRY.maxAttempts - 2,
        );

        await delivery.processDue('contexts');

        expect(onDeadLetter).not.toHaveBeenCalled();
      });

      it('undoes nothing where another instance took the delivery over', async () => {
        const onDeadLetter = vi.fn(async () => undefined);
        const { delivery, context } = failing(onDeadLetter);
        context.settledElsewhere = true;

        await delivery.processDue('contexts');

        expect(onDeadLetter).not.toHaveBeenCalled();
      });

      it('commits no dead letter when it cannot be undone, and reports why the attempt failed', async () => {
        const { delivery, context, reports } = failing(async () => {
          throw new Error('connection terminated');
        });

        await expect(delivery.processDue('contexts')).rejects.toThrow(
          'connection terminated',
        );

        expect(context.steps.slice(-3)).toEqual(['begin', 'update', 'logged']);
        expect(reports.report).toHaveBeenCalledExactlyOnceWith(
          new Error('nobody home'),
          { source: 'test.door' },
        );
      });

      it('dead-letters an event that it cannot read, with nothing undone', async () => {
        const onDeadLetter = vi.fn(async () => undefined);
        const { delivery, context } = failing(
          onDeadLetter,
          DEFAULT_RETRY.maxAttempts - 1,
          () => {
            throw new Error('not an event');
          },
        );

        await delivery.processDue('contexts');

        expect(onDeadLetter).not.toHaveBeenCalled();
        expect(context.updates).toEqual([
          LEASED,
          expect.objectContaining({ deadLetteredAt: NOW }),
        ]);
      });
    });

    it('undoes nothing after a call that worked and could not be recorded', async () => {
      const onDeadLetter = vi.fn(async () => undefined);
      const { delivery, context } = delivering(
        async () => undefined,
        DEFAULT_RETRY.maxAttempts - 1,
        { callsOut: true, onDeadLetter },
      );
      context.failingUpdateAt = 1;

      await delivery.processDue('contexts');

      expect(context.updates).toEqual([
        LEASED,
        expect.objectContaining({ deadLetteredAt: NOW }),
      ]);
      expect(onDeadLetter).not.toHaveBeenCalled();
    });

    it('counts and reports nothing where another instance took the delivery over', async () => {
      const { delivery, context, logger, reports, telemetry } = delivering(
        async () => undefined,
        0,
        CALLS_OUT,
      );
      context.settledElsewhere = true;

      await delivery.processDue('contexts');

      expect(context.updates).toEqual([LEASED]);
      expect(reports.report).not.toHaveBeenCalled();
      expect(telemetry.count).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ eventId: 'event_1' }),
        'Another instance took over this domain event delivery after its lease ended',
      );
    });

    it('counts a failed recording of a call that worked as an attempt, so it ends dead-lettered', async () => {
      const { delivery, context, logger, reports } = delivering(
        async () => undefined,
        DEFAULT_RETRY.maxAttempts - 1,
        CALLS_OUT,
      );
      context.failingUpdateAt = 1;

      await delivery.processDue('contexts');

      expect(context.updates).toEqual([
        LEASED,
        expect.objectContaining({
          attempts: DEFAULT_RETRY.maxAttempts,
          lastError: 'connection terminated',
          deadLetteredAt: NOW,
        }),
      ]);
      expect(logger.error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ err: new Error('connection terminated') }),
        'Recording a handled domain event delivery',
      );
      expect(reports.report).toHaveBeenCalledOnce();
    });

    it('leaves a call that worked to its lease when nothing can be recorded', async () => {
      const { delivery, context, logger, reports } = delivering(
        async () => undefined,
        0,
        CALLS_OUT,
      );
      context.failingUpdateAt = 1;
      context.failingUpdates = 1;
      context.failingUpdatesFrom = 1;

      await delivery.processDue('contexts');

      expect(context.updates).toEqual([LEASED]);
      expect(reports.report).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ err: new Error('connection terminated') }),
        'Recording a handled domain event delivery; it is retried once its lease ends',
      );
    });

    it('logs an error when the lease could not be renewed before it ends', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      let now = NOW;
      const { delivery, context, logger } = delivering(
        async () => {
          now = new Date(NOW.getTime() + LEASE_MS - LEASE_RENEWAL_MS);
          context.failingUpdates = 1;
          context.failingUpdatesFrom = 1;
          await vi.advanceTimersByTimeAsync(LEASE_RENEWAL_MS);
        },
        0,
        CALLS_OUT,
        { now: () => now },
      );

      await delivery.processDue('contexts');
      vi.useRealTimers();

      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ err: new Error('connection terminated') }),
        'Renewing the lease of a domain event delivery; another instance may take it over while it still runs',
      );
    });

    describe('at a stop', () => {
      const AGAIN_AFTER_MS = 10 * 60 * 1000;

      const leaving = (attempts = 0) => {
        const process = new AbortController();
        const given = delivering(
          async (_event, _record, stopping) => {
            process.abort();

            if (stopping?.aborted) {
              throw new LeftAtStopError(AGAIN_AFTER_MS);
            }
          },
          attempts,
          CALLS_OUT,
        );

        return { ...given, stopping: process.signal };
      };

      it('gives back a delivery its subscriber left halfway: due when it says, with no attempt, error or report', async () => {
        const { delivery, context, logger, reports, telemetry, stopping } =
          leaving(DEFAULT_RETRY.maxAttempts - 1);

        expect(await delivery.processDue('contexts', { stopping })).toBe(1);

        expect(context.updates).toEqual([
          LEASED,
          { dueAt: new Date(NOW.getTime() + AGAIN_AFTER_MS) },
        ]);
        expect(context.leasesGuarded).toContainEqual(LEASED.dueAt);
        expect(logger.error).not.toHaveBeenCalled();
        expect(reports.report).not.toHaveBeenCalled();
        expect(telemetry.count).toHaveBeenCalledExactlyOnceWith(
          'spotlight.outbox.deliveries',
          expect.objectContaining({ 'spotlight.delivery.outcome': 'left' }),
        );
      });

      it('leaves the delivery to its lease when it cannot be given back', async () => {
        const { delivery, context, logger, reports, stopping } = leaving();
        context.failingUpdateAt = 1;

        await delivery.processDue('contexts', { stopping });

        expect(context.updates).toEqual([LEASED]);
        expect(reports.report).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ err: new Error('connection terminated') }),
          'Giving back a domain event delivery at a stop; it is delivered again once its lease ends',
        );
      });

      it('gives nothing back where another instance took the delivery over', async () => {
        const { delivery, context, logger, telemetry, stopping } = leaving();
        context.settledElsewhere = true;

        await delivery.processDue('contexts', { stopping });

        expect(context.updates).toEqual([LEASED]);
        expect(telemetry.count).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ eventId: 'event_1' }),
          'Another instance took over this domain event delivery after its lease ended',
        );
      });

      it.each([
        {
          how: 'finishes',
          failure: null,
          settled: { deliveredAt: NOW, attempts: 1 },
        },
        {
          how: 'fails',
          failure: new Error('nobody home'),
          settled: {
            attempts: 1,
            lastError: 'nobody home',
            dueAt: new Date(NOW.getTime() + 2000),
            deadLetteredAt: null,
          },
        },
      ])(
        'records a call that $how all the same after the stop',
        async ({ failure, settled }) => {
          const process = new AbortController();
          const { delivery, context } = delivering(
            async () => {
              process.abort();

              if (failure) {
                throw failure;
              }
            },
            0,
            CALLS_OUT,
          );

          await delivery.processDue('contexts', { stopping: process.signal });

          expect(context.updates).toEqual([LEASED, settled]);
        },
      );

      it('counts a subscriber that leaves while nothing stops as failed', async () => {
        const { delivery, context } = delivering(
          async () => {
            throw new LeftAtStopError();
          },
          0,
          CALLS_OUT,
        );

        await delivery.processDue('contexts', {
          stopping: new AbortController().signal,
        });

        expect(context.updates[1]).toMatchObject({ attempts: 1 });
      });

      it('gives back a delivery whose lease was renewed', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        let now = NOW;
        const process = new AbortController();
        const { delivery, context } = delivering(
          async () => {
            now = new Date(NOW.getTime() + LEASE_RENEWAL_MS);
            await vi.advanceTimersByTimeAsync(LEASE_RENEWAL_MS);
            process.abort();
            throw new LeftAtStopError();
          },
          0,
          CALLS_OUT,
          { now: () => now },
        );

        await delivery.processDue('contexts', { stopping: process.signal });
        vi.useRealTimers();

        const renewed = new Date(now.getTime() + LEASE_MS);

        expect(context.updates).toEqual([
          LEASED,
          { dueAt: renewed },
          { dueAt: now },
        ]);
        expect(context.leasesGuarded.slice(-1)).toEqual([renewed]);
      });

      it('tells no subscriber of a stop that is handled in the claiming transaction', async () => {
        const told: unknown[] = [];
        const { delivery } = delivering(async (_event, _record, stopping) => {
          told.push(stopping);
        });

        await delivery.processDue('contexts', {
          stopping: new AbortController().signal,
        });

        expect(told).toEqual([undefined]);
      });
    });
  });
});
