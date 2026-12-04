import { EventEmitter } from 'node:events';

import { InMemoryWorkSignals } from '@platform/signals/in-memory-work-signals';
import {
  RedisWorkSignals,
  type WorkSignalSubscriber,
} from '@platform/signals/redis-work-signals';
import {
  signalling,
  WorkSignalMappers,
} from '@platform/signals/work-signal-mappers';
import { WorkSignalling } from '@platform/signals/work-signalling';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import {
  callsIn,
  roomIn,
  workIn,
} from '@shared-kernel/application/ports/work-signals.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const logger = () =>
  partial<LoggerPort>({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  });

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

class Queued implements DomainEvent {
  readonly kind = 'thing.queued';

  constructor(readonly workspace: string) {}
}

class Ended implements DomainEvent {
  readonly kind = 'thing.ended';

  constructor(readonly workspace: string) {}
}

const MAPPERS = [
  signalling<Queued>('things.queued', ['thing.queued'], (event) =>
    workIn(event.workspace),
  ),
  signalling<Queued | Ended>(
    'things.room',
    ['thing.queued', 'thing.ended'],
    (event) => [roomIn(event.workspace), roomIn(event.workspace)],
  ),
];

const mapped = () => {
  const mappers = new WorkSignalMappers();
  mappers.register(MAPPERS);

  return mappers;
};

class Hub {
  readonly subscribers: FakeSubscriber[] = [];

  readonly publisher = {
    publish: vi.fn(async (channel: string, message: string) => {
      for (const each of this.subscribers) {
        each.heard(channel, message);
      }

      return this.subscribers.length;
    }),
  };

  subscriber(): FakeSubscriber {
    const subscriber = new FakeSubscriber();
    this.subscribers.push(subscriber);

    return subscriber;
  }
}

class FakeSubscriber extends EventEmitter implements WorkSignalSubscriber {
  readonly patterns: string[] = [];
  failures = 0;

  psubscribe = vi.fn(async (pattern: string) => {
    if (this.failures > 0) {
      this.failures -= 1;
      throw new Error('Redis is down');
    }

    this.patterns.push(pattern);

    return 1;
  });

  heard(channel: string, message: string): void {
    if (this.patterns.some((each) => channel.startsWith(each.slice(0, -1)))) {
      this.emit('pmessage', this.patterns[0], channel, message);
    }
  }
}

describe('InMemoryWorkSignals', () => {
  it('wakes each watcher of a signalled topic once, and no watcher of another topic', () => {
    const signals = new InMemoryWorkSignals();
    const both = vi.fn();
    const calls = vi.fn();

    signals.watch([workIn('ws_1'), roomIn('ws_1')], both);
    signals.watch([callsIn('ws_1')], calls);
    signals.signal([workIn('ws_1'), roomIn('ws_1'), workIn('ws_2')]);

    expect(both).toHaveBeenCalledTimes(1);
    expect(calls).not.toHaveBeenCalled();
  });

  it('wakes no watcher that stopped watching', () => {
    const signals = new InMemoryWorkSignals();
    const watcher = vi.fn();

    signals.watch([workIn('ws_1')], watcher)();
    signals.signal([workIn('ws_1')]);

    expect(watcher).not.toHaveBeenCalled();
  });

  it('wakes every watcher when told to wake everyone', () => {
    const signals = new InMemoryWorkSignals();
    const work = vi.fn();
    const calls = vi.fn();

    signals.watch([workIn('ws_1')], work);
    signals.watch([callsIn('ws_2')], calls);
    signals.signalEveryone();

    expect(work).toHaveBeenCalledTimes(1);
    expect(calls).toHaveBeenCalledTimes(1);
  });
});

describe('WorkSignalMappers', () => {
  it('gives each topic once for the events it maps, and nothing for other events', () => {
    const topics = mapped().of(
      [new Queued('ws_1'), new Ended('ws_1'), new Ended('ws_2')],
      vi.fn(),
    );

    expect(topics).toEqual([workIn('ws_1'), roomIn('ws_1'), roomIn('ws_2')]);
    expect(mapped().of([{ kind: 'thing.unknown' }], vi.fn())).toEqual([]);
  });

  it('refuses two mappers of the same name', () => {
    const mappers = mapped();

    expect(() => mappers.register(MAPPERS)).toThrow(/things\.queued/);
  });

  it('keeps the topics of other mappers when one fails, and says which failed', () => {
    const mappers = mapped();
    const failure = new Error('no workspace');
    mappers.register([
      signalling<Queued>('things.broken', ['thing.queued'], () => {
        throw failure;
      }),
    ]);
    const failed = vi.fn();

    expect(mappers.of([new Queued('ws_1')], failed)).toEqual([
      workIn('ws_1'),
      roomIn('ws_1'),
    ]);
    expect(failed).toHaveBeenCalledWith('things.broken', failure);
  });
});

describe('WorkSignalling', () => {
  it('signals the topics of committed events', () => {
    const signals = new InMemoryWorkSignals();
    const watcher = vi.fn();
    signals.watch([workIn('ws_1')], watcher);

    new WorkSignalling(mapped(), signals, logger()).committed([
      new Queued('ws_1'),
    ]);

    expect(watcher).toHaveBeenCalledTimes(1);
  });

  it('signals nothing when no committed event maps to a topic', () => {
    const signals = partial<InMemoryWorkSignals>({ signal: vi.fn() });

    new WorkSignalling(mapped(), signals, logger()).committed([
      { kind: 'thing.unknown' },
    ]);

    expect(signals.signal).not.toHaveBeenCalled();
  });
});

describe('RedisWorkSignals', () => {
  it('wakes its own watchers at once, and watchers on another instance through Redis, once each', async () => {
    const hub = new Hub();
    const one = new RedisWorkSignals(
      hub.publisher,
      hub.subscriber(),
      logger(),
      telemetryInMemory(),
    );
    const two = new RedisWorkSignals(
      hub.publisher,
      hub.subscriber(),
      logger(),
      telemetryInMemory(),
    );
    await settled();
    const here = vi.fn();
    const there = vi.fn();
    one.watch([workIn('ws_1')], here);
    two.watch([workIn('ws_1')], there);

    one.signal([workIn('ws_1')]);

    expect(here).toHaveBeenCalledTimes(1);
    await settled();
    expect(here).toHaveBeenCalledTimes(1);
    expect(there).toHaveBeenCalledTimes(1);
  });

  it('ignores a message on a channel that names no work topic', async () => {
    const hub = new Hub();
    const subscriber = hub.subscriber();
    const signals = new RedisWorkSignals(
      hub.publisher,
      subscriber,
      logger(),
      telemetryInMemory(),
    );
    await settled();
    const watcher = vi.fn();
    signals.watch([workIn('ws_1')], watcher);

    subscriber.emit('pmessage', '*', 'spotlight-wake:other:ws_1', 'sender');
    subscriber.emit('pmessage', '*', 'workspace:ws_1', 'sender');

    expect(watcher).not.toHaveBeenCalled();
  });

  it('wakes every watcher when Redis connects again, since signals may have been lost', async () => {
    const hub = new Hub();
    const subscriber = hub.subscriber();
    const signals = new RedisWorkSignals(
      hub.publisher,
      subscriber,
      logger(),
      telemetryInMemory(),
    );
    await settled();
    const watcher = vi.fn();
    signals.watch([callsIn('ws_1')], watcher);

    subscriber.emit('ready');
    expect(watcher).not.toHaveBeenCalled();

    subscriber.emit('ready');
    expect(watcher).toHaveBeenCalledTimes(1);
  });

  it('watches again after Redis refused, then wakes every watcher', async () => {
    vi.useFakeTimers();

    try {
      const hub = new Hub();
      const subscriber = hub.subscriber();
      subscriber.failures = 1;
      const signals = new RedisWorkSignals(
        hub.publisher,
        subscriber,
        logger(),
        telemetryInMemory(),
        1_000,
      );
      const watcher = vi.fn();
      signals.watch([workIn('ws_1')], watcher);

      await vi.advanceTimersByTimeAsync(1_000);

      expect(subscriber.psubscribe).toHaveBeenCalledTimes(2);
      expect(watcher).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('still wakes its own watchers when it cannot publish, and counts the failure', async () => {
    const hub = new Hub();
    hub.publisher.publish.mockRejectedValue(new Error('Redis is down'));
    const log = logger();
    const telemetry = telemetryInMemory();
    const signals = new RedisWorkSignals(
      hub.publisher,
      hub.subscriber(),
      log,
      telemetry,
    );
    const watcher = vi.fn();
    signals.watch([workIn('ws_1')], watcher);

    signals.signal([workIn('ws_1')]);
    await settled();

    expect(watcher).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalled();
    expect(telemetry.counted).toEqual([
      {
        metric: 'spotlight.work_signals.publish_failures',
        attributes: { 'spotlight.work_signal.kind': 'work' },
      },
    ]);
  });
});
