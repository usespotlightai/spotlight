// Whether a browser learns of every change, through lost connections, lost and late messages and a log that is swept.
//
//   its connection drops, a change, it connects    // → it is sent the change
//   its connection drops, a change, the log is swept, it connects    // → it is told to fetch everything
import type { MessageEvent } from '@nestjs/common';
import { fieldOf } from '@platform/json/field-of';
import type { LiveChannel } from '@platform/live/live-feed.port';
import { LiveNotices } from '@platform/live/live-notices';
import { LiveStreams } from '@platform/live/live-streams';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { Subscription } from 'rxjs';

import { noting, saying, seen } from './histories';
import {
  NoticeLog,
  QUIET,
  settled,
  SlowFeed,
  type Way,
} from './live-stream-in-memory';

const ONE: LiveChannel = 'workspace:ws_1';
const TWO: LiveChannel = 'person:user_1';
const WATCHED = [ONE, TWO] as const;

const STEPS = [
  'a change',
  'a change, late',
  'a change, twice',
  'a change, lost',
  'the late one arrives',
  'the feed says it lost some',
  'its connection drops',
  'it connects',
  'the log answers',
  'the log fails',
  'the log is swept',
] as const;

type Step = (typeof STEPS)[number];

interface Standing {
  readonly late: number;
  readonly lost: boolean;
  readonly connected: boolean;
  readonly asked: number;
}

// What stands after a step, or null where the step cannot happen.
const NEXT: Readonly<Record<Step, (from: Standing) => Standing | null>> = {
  'a change': (from) => from,
  'a change, late': (from) => ({ ...from, late: from.late + 1 }),
  'a change, twice': (from) => (from.connected ? from : null),
  'a change, lost': (from) => ({ ...from, lost: true }),
  'the late one arrives': (from) =>
    from.late > 0 ? { ...from, late: from.late - 1 } : null,
  'the feed says it lost some': (from) =>
    from.lost ? { ...from, lost: false } : null,
  'its connection drops': (from) =>
    from.connected ? { ...from, connected: false } : null,
  'it connects': (from) => ({
    ...from,
    connected: true,
    asked: from.asked + 2,
  }),
  'the log answers': (from) =>
    from.asked > 0 ? { ...from, asked: from.asked - 1 } : null,
  'the log fails': (from) =>
    from.asked > 0
      ? { ...from, asked: from.asked - (from.asked % 2 === 0 ? 2 : 1) }
      : null,
  'the log is swept': (from) => from,
};

const walks = (
  most: number,
  of: readonly Step[] = STEPS,
  from: Standing = { late: 0, lost: false, connected: true, asked: 0 },
): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...of.flatMap((step) => {
          const next = NEXT[step](from);

          return next === null
            ? []
            : walks(most - 1, of, next).map((rest) => [step, ...rest]);
        }),
      ];

const CONNECTING: readonly Step[] = [
  'a change',
  'its connection drops',
  'it connects',
  'the log answers',
  'the log is swept',
];

// The browser, simpler than live-sequences.ts and useLiveStream.ts have it: it keeps the last sequence of each channel up to
// which it has everything, and connects again when it hears one beyond the next.
class Browser {
  readonly heard = new Set<string>();
  // How many changes there were, and the last sequences, when it last fetched everything.
  fetched = 0;
  fetchedUpTo = new Map<string, number>();
  readonly applied = new Map<string, number>();
  isBehind = true;
  readonly #ahead = new Map<string, Set<number>>();
  #connection: Subscription | null = null;

  constructor(
    private readonly streams: LiveStreams,
    private readonly log: NoticeLog,
    private readonly changes: () => number,
  ) {}

  connect(): void {
    this.drop();
    this.isBehind = false;
    this.#ahead.clear();
    this.#connection = this.streams
      .open(
        WATCHED,
        new Map(
          WATCHED.flatMap((channel) => {
            const applied = this.applied.get(channel);

            return applied === undefined ? [] : [[channel, applied] as const];
          }),
        ),
      )
      .subscribe((event) => {
        this.#received(event);
      });
  }

  drop(): void {
    this.#connection?.unsubscribe();
    this.#connection = null;
    this.isBehind = true;
  }

  #received({ type, data }: MessageEvent): void {
    if (type === 'resync') {
      this.isBehind = true;
    } else if (type === 'ready') {
      this.#ready(
        fieldOf(data, 'complete') === true,
        WATCHED.flatMap((channel) => {
          const head = fieldOf(fieldOf(data, 'heads'), channel);

          return typeof head === 'number' ? [[channel, head] as const] : [];
        }),
      );
    } else {
      const channel = fieldOf(data, 'channel');
      const sequence = fieldOf(data, 'sequence');

      this.heard.add(`${String(fieldOf(data, 'topic'))} on ${String(channel)}`);

      if (
        typeof channel === 'string' &&
        typeof sequence === 'number' &&
        this.applied.has(channel)
      ) {
        this.#ahead.set(
          channel,
          new Set([...(this.#ahead.get(channel) ?? []), sequence]),
        );
        this.#absorb(channel);
        this.isBehind ||= (this.#ahead.get(channel)?.size ?? 0) > 0;
      }
    }
  }

  #ready(
    isComplete: boolean,
    heads: readonly (readonly [string, number])[],
  ): void {
    if (isComplete) {
      for (const [channel, head] of heads) {
        this.applied.set(
          channel,
          Math.max(this.applied.get(channel) ?? 0, head),
        );
        this.#absorb(channel);
      }

      return;
    }

    this.fetched = this.changes();
    this.fetchedUpTo = new Map(
      WATCHED.map((channel) => [channel, this.log.head(channel)]),
    );
    this.#ahead.clear();

    for (const [channel, head] of heads) {
      this.applied.set(channel, head);
    }

    this.isBehind ||= WATCHED.some((channel) => !this.applied.has(channel));
  }

  #absorb(channel: string): void {
    const ahead = this.#ahead.get(channel) ?? new Set();
    let applied = this.applied.get(channel) ?? 0;

    while (ahead.has(applied + 1)) {
      applied += 1;
    }

    this.applied.set(channel, applied);
    this.#ahead.set(
      channel,
      new Set([...ahead].filter((sequence) => sequence > applied)),
    );
  }
}

const driver = async (
  steps: readonly Step[],
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const log = new NoticeLog();
  const feed = new SlowFeed();
  const notices = new LiveNotices(feed, log, QUIET);
  const streams = new LiveStreams(feed, log, () => 0, QUIET);
  let changes = 0;
  const browser = new Browser(streams, log, () => changes);
  // It stays connected, whatever happens to the first.
  const other = new Browser(streams, log, () => changes);
  const browsers = [browser, other];

  // What happens to the change happens on the first channel only.
  const publish = (way: Way): void => {
    changes += 1;
    feed.ways = { [ONE]: way };
    notices.publish(
      WATCHED.map((channel, id) => ({
        id,
        channel,
        topic: `change ${changes}`,
        ids: {},
      })),
    );
  };
  const quiet = async (): Promise<void> => {
    await settled();

    while (log.isAsked() || feed.isLate() || feed.owesResync) {
      if (log.isAsked()) {
        log.answer();
      } else if (feed.isLate()) {
        feed.arrive();
      } else {
        feed.resync();
      }

      await settled();
    }
  };

  try {
    publish('at once');
    await settled();
    browser.connect();
    other.connect();
    await quiet();

    for (const step of steps) {
      switch (step) {
        case 'a change':
          publish('at once');
          break;
        case 'a change, late':
          publish('late');
          break;
        case 'a change, twice':
          publish('twice');
          break;
        case 'a change, lost':
          publish('lost');
          break;
        case 'the late one arrives':
          feed.arrive();
          break;
        case 'the feed says it lost some':
          feed.resync();
          break;
        case 'its connection drops':
          browser.drop();
          break;
        case 'it connects':
          browser.connect();
          break;
        case 'the log answers':
          log.answer();
          break;
        case 'the log fails':
          log.fail();
          break;
        case 'the log is swept':
          log.forget();
          break;
      }

      await settled();
    }

    await quiet();

    // A browser that is behind connects again, and needs no more than a few times.
    for (
      let again = 0;
      again < 5 && browsers.some(({ isBehind }) => isBehind);
      again += 1
    ) {
      browsers
        .filter(({ isBehind }) => isBehind)
        .forEach((each) => {
          each.connect();
        });
      await quiet();
    }

    observe(
      'missed',
      browsers.flatMap(({ heard, fetched }) =>
        Array.from({ length: changes }, (_, index) => index + 1)
          .filter((change) => change > fetched)
          .flatMap((change) =>
            WATCHED.map((channel) => `change ${change} on ${channel}`),
          )
          .filter((each) => !heard.has(each)),
      ),
    );
    observe(
      'behind',
      browsers.flatMap(({ isBehind, applied, fetchedUpTo }) =>
        WATCHED.filter((channel) => {
          const head = log.head(channel);

          return (
            isBehind ||
            (applied.get(channel) !== head &&
              (fetchedUpTo.get(channel) ?? 0) < head)
          );
        }),
      ),
    );
  } finally {
    browsers.forEach((each) => {
      each.drop();
    });
  }
};

oracleProperty({
  id: 'live-clients',
  law: {
    statement:
      'In the end a browser has every change: it heard it, or it was told to fetch everything after the change was made. That holds whatever connections drop, whatever the feed loses, brings late or brings twice, and whenever the log fails or is swept, as long as the browser connects again when it hears of a gap or that the feed lost some. It also has the last sequence of each channel then, or fetched everything at or after it.',
    authority:
      "The generated test that this one replaces, in live-streams.property.spec.ts (#756): 'brings a client that reopens on a gap or a resync up to every head, or tells it to fetch everything again'. That is what live streams are for.",
    limits:
      'Up to four steps, or five of connecting with late or with lost changes. The browser is a small one of its own, simpler than the real one in live-sequences.ts and useLiveStream.ts of the web app. It fetches everything in no time. The feed says that it lost some at the latest once nothing else is under way. A change that the log could not number is not covered: a browser that was not connected then never hears of it.',
  },
  owns: [
    'src/platform/live/live-streams.ts#LiveStreams.open',
    'src/platform/live/live-replay.ts#replayOf',
    'src/platform/live/live-notices.ts#LiveNotices.publish',
  ],
  histories: [
    ...walks(4),
    ...new Map(
      [
        ...walks(5, [...CONNECTING, 'a change, late', 'the late one arrives']),
        ...walks(5, [...CONNECTING, 'a change, lost']),
      ]
        .filter((steps) => steps.length > 4 && steps.includes('it connects'))
        .map((steps) => [steps.join(), steps]),
    ).values(),
  ],
  label: (steps) => steps.join('; ') || 'nothing',
  model: () => [],
  driver: noting(driver),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'missed',
      'it has every change',
      seen(observations, 'missed'),
      expected,
    ) ??
    differs(
      'behind',
      'it is up to the last of every channel',
      seen(observations, 'behind'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it missed one',
      law: 'it has every change',
      history: { enumerated: 0 },
      corrupt: saying('missed', ['change 1 on workspace:ws_1']),
    },
    {
      name: 'it is behind on a channel',
      law: 'it is up to the last of every channel',
      history: { enumerated: 0 },
      corrupt: saying('behind', ['workspace:ws_1']),
    },
  ],
});
