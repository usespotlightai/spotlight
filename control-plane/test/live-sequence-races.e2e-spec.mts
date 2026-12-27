import { randomUUID } from 'node:crypto';
import { setTimeout as waited } from 'node:timers/promises';

import type { MessageEvent } from '@nestjs/common';
import { CauseCarrier } from '@platform/events/cause-carrier';
import { EventOutbox } from '@platform/events/event-outbox';
import { EventProjections } from '@platform/events/event-projections';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import {
  ChangeNotices,
  changedIn,
  noticing,
  type SequencedNotice,
} from '@platform/live/change-notices';
import { DrizzleLiveNoticeLog } from '@platform/live/drizzle-live-notice-log';
import { InMemoryLiveFeed } from '@platform/live/in-memory-live-feed';
import {
  type LiveChannel,
  type LiveFeedPort,
  type LiveListener,
  type LiveMessage,
  workspaceChannel,
} from '@platform/live/live-feed.port';
import { LiveNotices } from '@platform/live/live-notices';
import { LiveStreams } from '@platform/live/live-streams';
import { LiveWrites } from '@platform/live/live-writes';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  liveChannel,
  liveNotice,
  livePendingNotice,
} from '@platform/persistence/drizzle/schemas/live.schema';
import { InMemoryWorkSignals } from '@platform/signals/in-memory-work-signals';
import { WorkSignalMappers } from '@platform/signals/work-signal-mappers';
import { WorkSignalling } from '@platform/signals/work-signalling';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { itemAt } from '@shared-kernel/domain/item-at';
import { oracleProperty } from '@tanstack/oracles';
import fc from 'fast-check';
import type { Subscription } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { judgedBy, type Premises } from './support/laws.mjs';
import { and, eq, inArray, sql } from './support/sql';

const TOUCHED = 'live-race.touched';
const READY_WAIT_MS = 10_000;

class Touched implements DomainEvent {
  readonly kind = TOUCHED;

  constructor(
    readonly marker: string,
    readonly workspaceIds: readonly string[],
  ) {}
}

class RolledBack extends Error {}

const logger: LoggerPort = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

class RecordingFeed implements LiveFeedPort {
  readonly #inner = new InMemoryLiveFeed();
  readonly published: { channel: LiveChannel; message: LiveMessage }[] = [];

  publish(channel: LiveChannel, message: LiveMessage): void {
    this.published.push({ channel, message });
    this.#inner.publish(channel, message);
  }

  subscribe(
    channels: readonly LiveChannel[],
    listener: LiveListener,
  ): () => void {
    return this.#inner.subscribe(channels, listener);
  }

  watched(): Promise<void> {
    return Promise.resolve();
  }
}

let database: TestDatabase;
let db: DrizzleDatabase;
let context: DrizzleContext;
let log: DrizzleLiveNoticeLog;

beforeAll(async () => {
  database = await openDatabase('live_sequence_races');
  db = database.db;
  context = new DrizzleContext(db);
  log = new DrizzleLiveNoticeLog(context, logger);
}, 60_000);

afterAll(async () => {
  await database.close();
});

const wiredTo = (feed: RecordingFeed): EventOutbox => {
  const types = new PayloadTypes();
  types.register('live-race', [Touched]);
  const notices = new ChangeNotices();
  notices.register([
    noticing<Touched>('live-race.touched', [TOUCHED], (event) =>
      event.workspaceIds.map((workspaceId) =>
        changedIn(workspaceId, 'race', { marker: event.marker }),
      ),
    ),
  ]);

  return new EventOutbox(
    context,
    new EventSubscribers(),
    types,
    new IntegrationEventMappers(),
    new EventProjections(),
    notices,
    new LiveNotices(feed, log, logger),
    new WorkSignalling(
      new WorkSignalMappers(),
      new InMemoryWorkSignals(),
      logger,
    ),
    { generate: () => randomUUID() },
    { now: () => new Date(), sleep: async () => undefined },
    new CauseCarrier(),
    logger,
    telemetryInMemory(),
  );
};

type Ending = 'commit' | 'rollback' | 'savepoint';

interface Writer {
  readonly on: readonly (0 | 1)[];
  // How many changes it records in its transaction.
  readonly changes: number;
  readonly ending: Ending;
}

interface Race {
  readonly before: number;
  readonly resumeBack: number;
  readonly writers: readonly Writer[];
  readonly opensAfterMs: number;
  readonly trimsAfterMs: number | null;
}

const writer: fc.Arbitrary<Writer> = fc.record({
  on: fc.array(fc.constantFrom<0 | 1>(0, 1), { minLength: 1, maxLength: 3 }),
  changes: fc.integer({ min: 1, max: 4 }),
  ending: fc.oneof(
    { weight: 3, arbitrary: fc.constant<Ending>('commit') },
    { weight: 1, arbitrary: fc.constant<Ending>('rollback') },
    { weight: 1, arbitrary: fc.constant<Ending>('savepoint') },
  ),
});

const race: fc.Arbitrary<Race> = fc.record({
  before: fc.integer({ min: 0, max: 4 }),
  resumeBack: fc.nat({ max: 4 }),
  writers: fc.array(writer, { minLength: 2, maxLength: 5 }),
  opensAfterMs: fc.integer({ min: 0, max: 6 }),
  trimsAfterMs: fc.oneof(
    { weight: 3, arbitrary: fc.constant(null) },
    { weight: 2, arbitrary: fc.integer({ min: 0, max: 6 }) },
  ),
});

interface Written {
  readonly marker: string;
  readonly kept: boolean;
}

interface Done {
  readonly written: readonly Written[];
  readonly sequenced: readonly (readonly SequencedNotice[])[];
  readonly header: string | null;
}

interface Raced {
  readonly input: Race;
  readonly channels: readonly [LiveChannel, LiveChannel];
  readonly done: readonly Done[];
  readonly feed: RecordingFeed;
  readonly stored: readonly { channel: string; sequence: number }[];
  readonly heads: ReadonlyMap<string, number>;
  readonly since: ReadonlyMap<LiveChannel, number>;
  readonly heard: readonly MessageEvent[];
}

const markerOf = (data: unknown): unknown => {
  if (typeof data !== 'object' || data === null || !('ids' in data)) {
    return undefined;
  }

  const ids = data.ids;

  return typeof ids === 'object' && ids !== null && 'marker' in ids
    ? ids.marker
    : undefined;
};

const positionIn = (
  event: MessageEvent,
): { readonly channel: string; readonly sequence: number } | null => {
  if (event.type !== 'changed' || typeof event.data !== 'object') {
    return null;
  }

  const channel = 'channel' in event.data ? event.data.channel : undefined;
  const sequence = 'sequence' in event.data ? event.data.sequence : undefined;

  return typeof channel === 'string' && typeof sequence === 'number'
    ? { channel, sequence }
    : null;
};

const writing = async (
  outbox: EventOutbox,
  workspaceIds: readonly [string, string],
  each: Writer,
): Promise<Done> => {
  const published: Promise<readonly SequencedNotice[]>[] = [];
  const touched = (marker: string) =>
    new Touched(
      marker,
      [...new Set(each.on)].map((at) => workspaceIds[at]),
    );
  const first = Array.from({ length: each.changes }, () => randomUUID());
  const second = randomUUID();

  await LiveWrites.within(published, async () => {
    if (each.ending === 'commit') {
      await outbox.record(first.map(touched));
      return;
    }

    if (each.ending === 'rollback') {
      await context
        .inTransaction(async () => {
          await outbox.record(first.map(touched));
          throw new RolledBack();
        })
        .catch((error: unknown) => {
          if (!(error instanceof RolledBack)) {
            throw error;
          }
        });
      return;
    }

    await context.inTransaction(async () => {
      await outbox.record(first.map(touched));
      await context
        .inSavepoint(async () => {
          await outbox.record([touched(second)]);
          throw new RolledBack();
        })
        .catch((error: unknown) => {
          if (!(error instanceof RolledBack)) {
            throw error;
          }
        });
    });
  });

  return {
    written: [
      ...first.map((marker) => ({
        marker,
        kept: each.ending !== 'rollback',
      })),
      ...(each.ending === 'savepoint' ? [{ marker: second, kept: false }] : []),
    ],
    sequenced: await Promise.all(published),
    header: await LiveWrites.headerOf(published),
  };
};

const raced = async (input: Race): Promise<Raced> => {
  const workspaceIds = [`ws_${randomUUID()}`, `ws_${randomUUID()}`] as const;
  const channels = [
    workspaceChannel(workspaceIds[0]),
    workspaceChannel(workspaceIds[1]),
  ] as const;
  const feed = new RecordingFeed();
  const outbox = wiredTo(feed);

  for (let each = 0; each < input.before; each++) {
    await writing(outbox, workspaceIds, {
      on: [0],
      changes: 1,
      ending: 'commit',
    });
  }

  feed.published.length = 0;
  const since = new Map<LiveChannel, number>([
    [channels[0], Math.max(0, input.before - input.resumeBack)],
    [channels[1], 0],
  ]);
  const heard: MessageEvent[] = [];
  const streams = new LiveStreams(feed, log, () => 0, logger);
  const subscriptions: Subscription[] = [];
  const opened = async () => {
    await waited(input.opensAfterMs);
    subscriptions.push(
      streams.open(channels, since).subscribe((event) => heard.push(event)),
    );

    return null;
  };
  const trimmed = async (ms: number) => {
    await waited(ms);
    await log.prune(new Date(Date.now() + 60_000), 1_000);

    return null;
  };

  try {
    const results = await Promise.allSettled([
      ...input.writers.map((each) => writing(outbox, workspaceIds, each)),
      opened(),
      ...(input.trimsAfterMs === null ? [] : [trimmed(input.trimsAfterMs)]),
    ]);
    const done = results.flatMap((result) => {
      if (result.status === 'rejected') {
        throw result.reason;
      }

      return result.value === null ? [] : [result.value];
    });

    for (
      let spent = 0;
      spent < READY_WAIT_MS && !heard.some((event) => event.type === 'ready');
      spent += 5
    ) {
      await waited(5);
    }

    const stored = await db
      .select({ channel: liveNotice.channel, sequence: liveNotice.sequence })
      .from(liveNotice)
      .where(inArray(liveNotice.channel, [...channels]));
    const heads = await db
      .select({
        channel: liveChannel.channel,
        lastSequence: liveChannel.lastSequence,
      })
      .from(liveChannel)
      .where(inArray(liveChannel.channel, [...channels]));

    return {
      input,
      channels,
      done,
      feed,
      stored,
      heads: new Map(heads.map((row) => [row.channel, row.lastSequence])),
      since,
      heard: [...heard],
    };
  } finally {
    for (const subscription of subscriptions) {
      subscription.unsubscribe();
    }
  }
};

const raceSequences = (result: Raced, channel: LiveChannel) =>
  result.done
    .flatMap((each) => each.sequenced.flat())
    .filter((notice) => notice.channel === channel)
    .map((notice) => notice.sequence);

const TWO_WRITERS = {
  name: 'two writers of several changes on two channels, one with a savepoint that rolls back',
  history: {
    before: 2,
    resumeBack: 1,
    writers: [
      { on: [0, 1], changes: 3, ending: 'commit' },
      { on: [0], changes: 2, ending: 'savepoint' },
    ],
    opensAfterMs: 0,
    trimsAfterMs: null,
  },
} as const;

const PREMISES: Premises<Raced> = {
  'two writers record several changes on one channel': ({ input }) =>
    ([0, 1] as const).some(
      (channel) =>
        input.writers.filter(
          (each) =>
            each.changes > 1 &&
            each.ending !== 'rollback' &&
            each.on.includes(channel),
        ).length > 1,
    ),
  'a transaction rolls back': ({ input }) =>
    input.writers.some((each) => each.ending !== 'commit'),
  'retention trims the log': ({ input }) => input.trimsAfterMs !== null,
};

oracleProperty({
  id: 'live-sequence-races',
  law: {
    statement:
      'Writers that publish live changes at the same moment number them so that each channel counts up by one with no gap, and the notices of one write stay together. A notice of a rolled-back transaction gets no number and is not sent; a committed one is stored and sent once. Each write is told the last sequence of its own notices. A stream that opens in the middle comes up to every head, by a full replay or by a reload that it is told of.',
    authority:
      "The race tests this replaces (#754): 'gives every committed notice its own sequence, so a channel counts up by one with no gap', 'gives the notices of one write on one channel a block of sequences no other write breaks into', 'never numbers or sends a notice of a rolled-back transaction, and sends each committed one once', 'stores a notice for every sequence it hands out, unless retention trimmed it', 'tells each write the last sequence of its own notices on each channel, and nothing of the others', 'brings a stream opened during the race up to every head, after a full replay or a told reload'.",
    limits:
      'Two channels, two to five writers of one to four changes, one stream and at most one trim. Postgres decides who comes first, so a history covers one order per run.',
  },
  owns: [
    'src/platform/live/drizzle-live-notice-log.ts#DrizzleLiveNoticeLog',
    'src/platform/live/live-notices.ts#LiveNotices',
    'src/platform/live/live-streams.ts#LiveStreams.open',
    'src/platform/live/live-writes.ts#LiveWrites.headerOf',
  ],
  histories: {
    arbitrary: race,
    // As many as the six tests before it had together. Each law now judges all of them.
    runs: 360,
    fixedSeeds: [],
    measured: Object.keys(PREMISES),
    fixed: [TWO_WRITERS],
  },
  timeout: 180_000,
  ...judgedBy<Race, Raced>(
    raced,
    [
      {
        law: 'a channel counts its committed notices up by one, with no gap',
        holds: (result) =>
          result.channels.every((channel, at) => {
            const before = at === 0 ? result.input.before : 0;
            const sequences = raceSequences(result, channel);
            const head = result.heads.get(channel) ?? 0;

            return (
              sequences.every((sequence) => sequence !== null) &&
              new Set(sequences).size === sequences.length &&
              head === before + sequences.length &&
              sequences.every(
                (sequence) => sequence > before && sequence <= head,
              )
            );
          }),
        broken: {
          history: { fixed: TWO_WRITERS.name },
          shows: (outcome) => ({
            ...outcome,
            done: outcome.done.map((each) => ({
              ...each,
              sequenced: each.sequenced.map((notices) =>
                notices.map((notice) => ({ ...notice, sequence: null })),
              ),
            })),
          }),
        },
      },
      {
        law: 'no other write breaks into the block of sequences of one write',
        holds: (result) =>
          result.done.every((each) =>
            each.sequenced.every((notices) =>
              result.channels.every((channel) => {
                const sequences = notices
                  .filter((notice) => notice.channel === channel)
                  .map((notice) => notice.sequence ?? 0);

                return sequences.every(
                  (sequence, at) => sequence === (sequences[0] ?? 0) + at,
                );
              }),
            ),
          ),
        broken: {
          history: { fixed: TWO_WRITERS.name },
          shows: (outcome) => ({
            ...outcome,
            done: outcome.done.map((each) => ({
              ...each,
              sequenced: each.sequenced.map((notices) =>
                notices.flatMap((notice) => [notice, notice]),
              ),
            })),
          }),
        },
      },
      {
        law: 'each committed notice is numbered and sent once, and none of a rolled-back transaction',
        holds: (result) => {
          const sent = result.feed.published.map((each) =>
            markerOf(each.message.data),
          );
          const numbered = result.done.flatMap((each) =>
            each.sequenced.flat().map((notice) => notice.ids.marker),
          );

          return result.done.every((each) =>
            each.written.every(({ marker, kept }) => {
              const channels = kept
                ? new Set(
                    result.input.writers[result.done.indexOf(each)]?.on ?? [],
                  ).size
                : 0;

              return (
                sent.filter((one) => one === marker).length === channels &&
                numbered.filter((one) => one === marker).length === channels
              );
            }),
          );
        },
        broken: {
          history: { fixed: TWO_WRITERS.name },
          shows: (outcome) => ({
            ...outcome,
            done: outcome.done.map((each) => ({
              ...each,
              written: each.written.map((one) => ({ ...one, kept: false })),
            })),
          }),
        },
      },
      {
        law: 'a notice is stored for every sequence, unless retention trimmed it',
        holds: (result) =>
          result.input.trimsAfterMs !== null ||
          result.channels.every((channel) => {
            const stored = result.stored
              .filter((row) => row.channel === channel)
              .map((row) => row.sequence)
              .sort((one, other) => one - other);

            return (
              stored.length === (result.heads.get(channel) ?? 0) &&
              stored.every((sequence, at) => sequence === at + 1)
            );
          }),
        broken: {
          history: { fixed: TWO_WRITERS.name },
          shows: (outcome) => ({ ...outcome, stored: outcome.stored.slice(1) }),
        },
      },
      {
        law: 'each write is told the last sequence of its own notices, and nothing of the others',
        holds: (result) =>
          result.done.every((each) => {
            const last = new Map<string, number>();

            for (const notice of each.sequenced.flat()) {
              last.set(
                notice.channel,
                Math.max(last.get(notice.channel) ?? 0, notice.sequence ?? 0),
              );
            }

            const expected =
              last.size === 0
                ? null
                : [...last]
                    .map(([channel, sequence]) => `${channel}@${sequence}`)
                    .sort()
                    .join(',');

            return (
              (each.header?.split(',').sort().join(',') ?? null) === expected
            );
          }),
        broken: {
          history: { fixed: TWO_WRITERS.name },
          shows: (outcome) => ({
            ...outcome,
            done: outcome.done.map((each) => ({ ...each, header: null })),
          }),
        },
      },
      {
        law: 'a stream opened during the race comes up to every head, after a full replay or a told reload',
        holds: (result) => {
          const at = result.heard.findIndex((event) => event.type === 'ready');
          const ready = itemAt(result.heard, at);
          const data =
            ready && typeof ready.data === 'object' ? ready.data : undefined;
          const complete =
            data && 'complete' in data ? data.complete : undefined;
          const heads = data && 'heads' in data ? data.heads : undefined;

          if (typeof heads !== 'object' || heads === null) {
            return false;
          }

          const reported = new Map(
            Object.entries(heads).flatMap(([channel, head]) =>
              typeof head === 'number' ? [[channel, head] as const] : [],
            ),
          );
          const known = new Set(
            result.heard
              .map(positionIn)
              .flatMap((position) =>
                position ? [`${position.channel}@${position.sequence}`] : [],
              ),
          );

          return (
            (complete === true || result.input.trimsAfterMs !== null) &&
            result.channels.every((channel) => {
              const head = result.heads.get(channel) ?? 0;
              const from =
                complete === true
                  ? (result.since.get(channel) ?? 0)
                  : (reported.get(channel) ?? 0);

              return Array.from(
                { length: Math.max(0, head - from) },
                (_, each) => from + each + 1,
              ).every((sequence) => known.has(`${channel}@${sequence}`));
            })
          );
        },
        broken: {
          history: { fixed: TWO_WRITERS.name },
          shows: (outcome) => ({ ...outcome, heard: [] }),
        },
      },
    ],
    PREMISES,
  ),
});

interface Left {
  readonly left: number;
  readonly writers: number;
  readonly sweeps: number;
}

interface Swept {
  readonly expected: number;
  readonly waiting: number;
  readonly sequences: readonly number[];
  readonly markers: number;
  readonly sent: number;
}

const swept = async ({ left, writers, sweeps }: Left): Promise<Swept> => {
  const workspaceIds = [`ws_${randomUUID()}`, `ws_${randomUUID()}`] as const;
  const channel = workspaceChannel(workspaceIds[0]);
  const feed = new RecordingFeed();
  const outbox = wiredTo(feed);
  const notices = new LiveNotices(feed, log, logger);
  const markers = Array.from({ length: left }, () => randomUUID());

  for (const marker of markers) {
    await context.inTransaction(() =>
      log.hold([changedIn(workspaceIds[0], 'race', { marker })]),
    );
  }

  const soon = new Date(Date.now() + 60_000);
  const done = await Promise.all([
    ...Array.from({ length: writers }, () =>
      writing(outbox, workspaceIds, {
        on: [0],
        changes: 1,
        ending: 'commit',
      }),
    ),
    ...Array.from({ length: sweeps }, async () => {
      await notices.publishLeft(soon, 100);
      return null;
    }),
  ]);
  const stored = await db
    .select({ sequence: liveNotice.sequence, ids: liveNotice.ids })
    .from(liveNotice)
    .where(inArray(liveNotice.channel, [channel]));
  const waiting = await db
    .select({ id: livePendingNotice.id })
    .from(livePendingNotice)
    .where(inArray(livePendingNotice.channel, [channel]));
  const expected = [
    ...markers,
    ...done.flatMap((each) =>
      each === null ? [] : each.written.map((one) => one.marker),
    ),
  ];

  return {
    expected: expected.length,
    waiting: waiting.length,
    sequences: stored.map((row) => row.sequence),
    markers: new Set(stored.map((row) => row.ids.marker)).size,
    sent: feed.published.length,
  };
};

const LEFT_BY_SWEEPS: readonly Left[] = [1, 2, 3, 4, 5].flatMap((left) =>
  [0, 1, 2, 3, 4].flatMap((writers) =>
    [1, 2, 3].map((sweeps) => ({ left, writers, sweeps })),
  ),
);

oracleProperty({
  id: 'live-sequence-sweep',
  law: {
    statement:
      'The notices of a process that stopped after the commit and before the numbering wait for a sweep, which numbers and sends each of them once, beside live writers and other sweeps.',
    authority:
      "The race test this replaces (#754): 'leaves its notices for the sweep, which numbers each of them once beside live writers'.",
    limits:
      'One channel. Postgres decides who comes first, so a history covers one order per run.',
  },
  owns: ['src/platform/live/live-notices.ts#LiveNotices.publishLeft'],
  histories: { enumerated: LEFT_BY_SWEEPS },
  label: ({ left, writers, sweeps }) =>
    `${left} left, ${writers} writers, ${sweeps} sweeps`,
  ...judgedBy<Left, Swept>(swept, [
    {
      law: 'each left notice is numbered and sent once',
      holds: ({ expected, waiting, sequences, markers, sent }) =>
        waiting === 0 &&
        sequences.length === expected &&
        markers === expected &&
        Math.max(...sequences) === expected &&
        sent === expected,
      broken: {
        history: { enumerated: '1 left, 0 writers, 1 sweeps' },
        shows: (outcome) => ({ ...outcome, sent: outcome.sent + 1 }),
      },
    },
  ]),
});

describe('a process that stops after the commit and before the numbering', () => {
  it('tells the browsers of a left notice also when it cannot be numbered, and keeps it for the next sweep', async () => {
    const [full, open] = [`ws_${randomUUID()}`, `ws_${randomUUID()}`];
    const channel = workspaceChannel(full);
    const feed = new RecordingFeed();
    const notices = new LiveNotices(feed, log, logger);
    const soon = new Date(Date.now() + 60_000);
    await db.execute(
      sql`insert into live_channel (channel, last_sequence) values (${channel}, 9223372036854775807)`,
    );
    await context.inTransaction(() =>
      log.hold([
        changedIn(full, 'race', { marker: 'left' }),
        changedIn(open, 'race', { marker: 'numbered' }),
      ]),
    );

    await notices.publishLeft(soon, 100);

    expect(feed.published.map((each) => each.message.data)).toEqual([
      { channel, topic: 'race', ids: { marker: 'left' } },
      {
        channel: workspaceChannel(open),
        topic: 'race',
        ids: { marker: 'numbered' },
        sequence: 1,
      },
    ]);

    await db.delete(liveChannel).where(eq(liveChannel.channel, channel));
    await notices.publishLeft(soon, 100);

    expect(feed.published.slice(-1)[0]?.message.data).toEqual({
      channel,
      topic: 'race',
      ids: { marker: 'left' },
      sequence: 1,
    });
  });

  it('numbers the notices behind a full sweep of ones that cannot be numbered', async () => {
    const [full, open] = [`ws_${randomUUID()}`, `ws_${randomUUID()}`];
    const sweep = 3;
    const notices = new LiveNotices(new RecordingFeed(), log, logger);
    const soon = new Date(Date.now() + 60_000);
    await db.execute(
      sql`insert into live_channel (channel, last_sequence) values (${workspaceChannel(full)}, 9223372036854775807)`,
    );
    await context.inTransaction(() =>
      log.hold([
        ...Array.from({ length: sweep }, (_, at) =>
          changedIn(full, 'race', { marker: `stuck ${at}` }),
        ),
        changedIn(open, 'race', { marker: 'behind' }),
      ]),
    );

    await notices.publishLeft(soon, sweep);
    await notices.publishLeft(soon, sweep);

    expect(
      await db
        .select({ ids: liveNotice.ids })
        .from(liveNotice)
        .where(eq(liveNotice.channel, workspaceChannel(open))),
    ).toEqual([{ ids: { marker: 'behind' } }]);

    await db
      .delete(liveChannel)
      .where(eq(liveChannel.channel, workspaceChannel(full)));
    await notices.publishLeft(soon, sweep);
    await notices.publishLeft(soon, sweep);

    expect(
      await db
        .select({ ids: liveNotice.ids })
        .from(liveNotice)
        .where(eq(liveNotice.channel, workspaceChannel(full)))
        .orderBy(liveNotice.sequence),
    ).toEqual([
      { ids: { marker: 'stuck 0' } },
      { ids: { marker: 'stuck 1' } },
      { ids: { marker: 'stuck 2' } },
    ]);
  });

  it('holds no notice of a transaction that rolls back', async () => {
    const workspaceId = `ws_${randomUUID()}`;

    await context
      .inTransaction(async () => {
        await log.hold([changedIn(workspaceId, 'race', { marker: 'gone' })]);
        throw new RolledBack();
      })
      .catch(() => undefined);

    const changes = await log.changes(
      workspaceChannel(workspaceId),
      0,
      ['race'],
      100,
    );
    expect(changes).toEqual({ head: 0, complete: true, notices: [] });
  });
});

describe('a process that stops after the numbering and before anyone is told', () => {
  // Long ago, where no other test numbers anything.
  const from = new Date('2020-01-01T09:00:00.000Z');
  const at = (seconds: number) => new Date(from.getTime() + seconds * 1_000);
  const EVER = { leastMs: 5_000, mostMs: 100 * 365 * 86_400_000 };

  const telling = () => {
    const feed = new RecordingFeed();

    return {
      notices: new LiveNotices(feed, log, logger),
      told: (...workspaceIds: readonly string[]) =>
        feed.published
          .filter((each) =>
            workspaceIds.map(workspaceChannel).includes(each.channel),
          )
          .map((each) => each.message.data),
    };
  };

  const numbered = async (
    workspaceId: string,
    marker: string,
    recordedAt: Date | null,
  ) => {
    const [notice] = await log.append(
      await log.hold([changedIn(workspaceId, 'race', { marker })]),
    );

    if (recordedAt) {
      await db
        .update(liveNotice)
        .set({ recordedAt })
        .where(
          and(
            eq(liveNotice.channel, workspaceChannel(workspaceId)),
            eq(liveNotice.sequence, notice.sequence ?? 0),
          ),
        );
    }
  };

  const lastOf = (workspaceId: string, marker: string) => ({
    channel: workspaceChannel(workspaceId),
    topic: 'race',
    ids: { marker },
    sequence: 2,
  });

  it('leaves the last notice of each channel to be told again, once nothing followed it', async () => {
    const [quiet, busy, long] = [
      `ws_${randomUUID()}`,
      `ws_${randomUUID()}`,
      `ws_${randomUUID()}`,
    ];
    const { notices, told } = telling();

    await numbered(long, 'long ago', at(-1));
    await numbered(quiet, 'first', at(0));
    await numbered(quiet, 'last', at(2));
    await numbered(busy, 'followed', at(1));
    await numbered(busy, 'just now', null);

    await notices.tellAgain(from, EVER, 10_000);
    expect(told(long, quiet, busy)).toEqual([lastOf(quiet, 'last')]);

    // Not further back than it is asked for, whatever time it goes on from.
    await notices.tellAgain(from, { leastMs: 0, mostMs: 60_000 }, 10_000);
    expect(told(long, quiet, busy)).toEqual([
      lastOf(quiet, 'last'),
      lastOf(busy, 'just now'),
    ]);
  });

  it('reads the time from the database, which stamps the notices', async () => {
    const [{ now }] = (
      await db.execute<{ now: string }>(
        sql`select extract(epoch from now()) * 1000 as now`,
      )
    ).rows;
    vi.useFakeTimers({
      toFake: ['Date'],
      now: Number(now) + 3_600_000,
    });

    try {
      const upTo = await telling().notices.tellAgain(null, EVER, 10_000);

      expect(upTo.getTime() - Number(now)).toBeLessThan(60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads on behind a full batch, also where it leaves out a notice of a channel it does not know', async () => {
    const behind = `ws_${randomUUID()}`;
    const unknown = `unknown:${randomUUID()}`;
    const { notices, told } = telling();

    await db.insert(liveChannel).values({ channel: unknown, lastSequence: 1 });
    await db.insert(liveNotice).values({
      channel: unknown,
      sequence: 1,
      topic: 'race',
      ids: {},
      recordedAt: at(100),
    });
    await numbered(behind, 'first', at(100));
    await numbered(behind, 'last', at(101));

    const upTo = await notices.tellAgain(at(100), EVER, 1);
    expect(upTo).toEqual(at(100));
    expect(told(behind)).toEqual([]);

    await notices.tellAgain(upTo, EVER, 2);
    expect(told(behind)).toEqual([lastOf(behind, 'last')]);
  });
});
