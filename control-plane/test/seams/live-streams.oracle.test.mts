// What a browser hears on its live stream, whatever happens while the stream opens.
//
//   it has 1 of 3, and opens    // → 2, 3, ready, and then each new change
//   it has 1 of 3, but 2 was deleted    // → ready, not complete: it fetches everything again
//   3 arrives late, after it was replayed    // → not sent again
//
// The log answers in two steps, first the last sequences and then the changes, and anything can happen between them.
import type { MessageEvent } from '@nestjs/common';
import type { LiveChannel } from '@platform/live/live-feed.port';
import { LiveNotices } from '@platform/live/live-notices';
import { LiveStreams } from '@platform/live/live-streams';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { NoticeLog, QUIET, settled, SlowFeed } from './live-stream-in-memory';

const ONE: LiveChannel = 'workspace:ws_1';
const TWO: LiveChannel = 'person:user_1';
const ELSEWHERE: LiveChannel = 'workspace:ws_9';
const WATCHED = [ONE, TWO] as const;

type Watched = (typeof WATCHED)[number];

// ---- Histories ----

// Each change is on both channels it watches and on one it does not, so all have the same sequences.
interface Start {
  readonly says: string;
  // How many changes there were. The last of them is still on its way.
  readonly changes: number;
  // What it has of the two channels.
  readonly at: readonly [number | null, number | null];
  // Those that were deleted from the log of the first channel.
  readonly gone: readonly number[];
}

const STARTS: readonly Start[] = [
  { says: 'it has all', changes: 3, at: [3, 3], gone: [] },
  {
    says: 'it has all, and the log none',
    changes: 3,
    at: [3, 3],
    gone: [1, 2, 3],
  },
  { says: 'it is one behind on one', changes: 3, at: [2, 3], gone: [1] },
  { says: 'it is behind on both', changes: 3, at: [1, 2], gone: [] },
  { says: 'it has none', changes: 3, at: [0, 0], gone: [] },
  { says: 'the first it missed is gone', changes: 3, at: [1, 2], gone: [1, 2] },
  { says: 'the last it missed is gone', changes: 3, at: [1, 1], gone: [3] },
  { says: 'it never connected', changes: 3, at: [null, null], gone: [] },
  { says: 'it knows only one', changes: 3, at: [2, null], gone: [] },
  { says: 'it is past the last on one', changes: 3, at: [5, 2], gone: [] },
];

const FAR_BEHIND: readonly Start[] = [
  { says: 'it is 1000 behind', changes: 1_003, at: [3, 1_003], gone: [] },
  { says: 'it is 1001 behind', changes: 1_003, at: [2, 1_003], gone: [] },
];

const STEPS = [
  'a change',
  'a change, late',
  'a change, twice',
  'a change without a number',
  'a late one arrives',
  'the feed lost some',
  'the log answers',
  'the log fails',
  'the log is swept',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  readonly start: Start;
  readonly steps: readonly Step[];
}

// Every sequence of the steps that can happen: an answer needs a question, and a late arrival something late.
const walks = (
  most: number,
  of: readonly Step[] = STEPS,
  answers = 0,
  late = 1,
): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...of
          .filter(
            (step) =>
              (step !== 'a late one arrives' || late > 0) &&
              (answers < 2 ||
                (step !== 'the log answers' &&
                  step !== 'the log fails' &&
                  step !== 'the log is swept')),
          )
          .flatMap((step) =>
            walks(
              most - 1,
              of,
              step === 'the log answers'
                ? answers + 1
                : step === 'the log fails'
                  ? 2
                  : answers,
              step === 'a change, late'
                ? late + 1
                : step === 'a late one arrives'
                  ? late - 1
                  : late,
            ).map((rest) => [step, ...rest]),
          ),
      ];

// The steps that an opening stream can get wrong together.
const RACING: readonly Step[] = [
  'a change',
  'a change, late',
  'a late one arrives',
  'the log answers',
  'the log is swept',
];

// ---- The model ----

interface Heard {
  readonly type: string;
  readonly data: unknown;
}

// Something the feed brought. It is owed, may be sent, or may not be sent any more.
interface Brought {
  readonly heard: Heard;
  readonly channel: Watched | null;
  readonly sequence: number | null;
}

type Due = 'owed' | 'may be sent' | 'was sent';

interface Expected {
  // Up to and with the word that it is ready.
  readonly opening: readonly Heard[];
  readonly after: readonly { readonly heard: Heard; readonly due: Due }[];
}

const LONGEST_REPLAY = 1_000;

const RESYNC: Heard = { type: 'resync', data: {} };

const changed = (
  channel: LiveChannel,
  change: number,
  sequence: number | null,
): Heard => ({
  type: 'changed',
  data: {
    topic: `change ${change}`,
    ids: { task: `task_${change}` },
    channel,
    ...(sequence === null ? {} : { sequence }),
  },
});

const model = ({ start, steps }: History): Expected => {
  const brought: Brought[] = [];
  const kept: Record<Watched, Map<number, Heard>> = {
    [ONE]: new Map(),
    [TWO]: new Map(),
  };
  const late: { readonly change: number; readonly sequence: number }[] = [];
  let changes = 0;
  let last = 0;
  let asked: number | null = null;
  let opening: readonly Heard[] | null = null;
  let replayed: Record<Watched, boolean> = { [ONE]: false, [TWO]: false };
  // Everything after this is new to it.
  let floor: Record<Watched, number> = {
    [ONE]: start.at[0] ?? 0,
    [TWO]: start.at[1] ?? 0,
  };

  const bring = (change: number, sequence: number | null): void => {
    for (const channel of WATCHED) {
      brought.push({
        heard: changed(channel, change, sequence),
        channel,
        sequence,
      });
    }
  };
  const numbered = (): { change: number; sequence: number } => {
    changes += 1;
    last += 1;

    for (const channel of WATCHED) {
      kept[channel].set(last, changed(channel, changes, last));
    }

    return { change: changes, sequence: last };
  };
  const answer = (): void => {
    if (opening !== null) {
      return;
    }

    if (asked === null) {
      asked = last;
      return;
    }

    const head = asked;
    const missed = start.at.map((from, at): readonly Heard[] | null => {
      if (from === null || from > head || head - from > LONGEST_REPLAY) {
        return null;
      }

      const log = kept[WATCHED[at]];
      const found = Array.from({ length: head - from }, (_, index) =>
        log.get(from + index + 1),
      ).filter((each) => each !== undefined);

      return found.length === head - from ? found : null;
    });

    replayed = { [ONE]: missed[0] !== null, [TWO]: missed[1] !== null };
    floor = { [ONE]: head, [TWO]: head };
    opening = [
      ...missed.flatMap((each) => each ?? []),
      {
        type: 'ready',
        data: {
          complete: missed.every((each) => each !== null),
          heads: { [ONE]: head, [TWO]: head },
        },
      },
    ];
  };

  while (changes < start.changes - 1) {
    numbered();
  }

  late.push(numbered());
  start.gone.forEach((each) => kept[ONE].delete(each));

  const arrive = (): void => {
    const next = late.shift();

    if (next) {
      bring(next.change, next.sequence);
    }
  };

  for (const step of steps) {
    switch (step) {
      case 'a change':
      case 'a change, twice': {
        const { change, sequence } = numbered();

        for (const channel of WATCHED) {
          for (const _ of step === 'a change' ? [1] : [1, 2]) {
            brought.push({
              heard: changed(channel, change, sequence),
              channel,
              sequence,
            });
          }
        }
        break;
      }
      case 'a change, late':
        late.push(numbered());
        break;
      case 'a change without a number':
        changes += 1;
        bring(changes, null);
        break;
      case 'a late one arrives':
        arrive();
        break;
      case 'the feed lost some':
        brought.push({ heard: RESYNC, channel: null, sequence: null });
        break;
      case 'the log answers':
        answer();
        break;
      case 'the log fails':
        opening = [{ type: 'ready', data: { complete: false, heads: {} } }];
        break;
      case 'the log is swept':
        kept[ONE].clear();
        kept[TWO].clear();
        break;
    }
  }

  // In the end the log answers, what is late arrives, and there is one more change.
  answer();
  answer();

  while (late.length > 0) {
    arrive();
  }

  const { change, sequence } = numbered();
  bring(change, sequence);

  return {
    opening: opening ?? [],
    after: brought.map((each) => {
      const { heard, channel } = each;

      if (
        channel === null ||
        each.sequence === null ||
        each.sequence > floor[channel]
      ) {
        return { heard, due: 'owed' };
      }

      const from = start.at[WATCHED.indexOf(channel)];

      return {
        heard,
        due:
          replayed[channel] && from !== null && each.sequence > from
            ? 'was sent'
            : 'may be sent',
      };
    }),
  };
};

// ---- The driver ----

const driver = async (
  { start, steps }: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const log = new NoticeLog();
  const feed = new SlowFeed();
  const notices = new LiveNotices(feed, log, QUIET);
  const streams = new LiveStreams(feed, log, () => 0, QUIET);
  const heard: Heard[] = [];
  let changes = 0;

  const publish = async (way: 'at once' | 'late' | 'twice'): Promise<void> => {
    changes += 1;
    feed.ways = { [ONE]: way, [TWO]: way };
    notices.publish(
      await notices.hold(
        [ONE, ELSEWHERE, TWO].map((channel) => ({
          channel,
          topic: `change ${changes}`,
          ids: { task: `task_${changes}` },
        })),
      ),
    );
    await settled();
  };

  while (changes < start.changes - 1) {
    await publish('at once');
  }

  await publish('late');
  log.forget(
    ({ channel, sequence }) => channel === ONE && start.gone.includes(sequence),
  );

  const subscription = streams
    .open(
      WATCHED,
      new Map(
        start.at.flatMap((from, at) =>
          from === null ? [] : [[WATCHED[at], from] as const],
        ),
      ),
    )
    .subscribe(({ type = 'none', data }: MessageEvent) => {
      heard.push({ type, data });
    });

  try {
    await settled();

    for (const step of steps) {
      switch (step) {
        case 'a change':
          await publish('at once');
          break;
        case 'a change, late':
          await publish('late');
          break;
        case 'a change, twice':
          await publish('twice');
          break;
        case 'a change without a number':
          log.refused = [ONE, ELSEWHERE, TWO];
          await publish('at once');
          log.refused = [];
          break;
        case 'a late one arrives':
          feed.arrive();
          break;
        case 'the feed lost some':
          feed.resync();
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

    while (log.isAsked()) {
      log.answer();
      await settled();
    }

    while (feed.isLate()) {
      feed.arrive();
    }

    await publish('at once');
  } finally {
    subscription.unsubscribe();
  }

  const ready = heard.findIndex(({ type }) => type === 'ready');

  observe('opening', heard.slice(0, ready + 1));
  observe('after', heard.slice(ready + 1));
};

// ---- The check ----

const isHeard = (value: unknown): value is readonly Heard[] =>
  Array.isArray(value);

const isSame = (one: Heard, other: Heard): boolean =>
  differs('', '', one, other) === undefined;

// What was left out though it was owed, or sent though it should not be, going by the order the feed brought them in.
const faultsIn = (
  heard: readonly Heard[],
  after: Expected['after'],
): readonly unknown[] => {
  const faults: unknown[] = [];
  let at = 0;

  for (const { heard: each, due } of after) {
    if (at < heard.length && isSame(heard[at], each) && due !== 'was sent') {
      at += 1;
    } else if (due === 'owed') {
      faults.push({ missing: each });
    }
  }

  return [...faults, ...heard.slice(at).map((each) => ({ extra: each }))];
};

oracleProperty({
  id: 'live-streams',
  law: {
    statement:
      'A stream first replays what the browser missed on each channel, once and in order, then says that it is ready with the last sequence of each channel, and then passes on every change the feed brings, in order. It is complete exactly when the log still had every change the browser missed on every channel, at most 1,000 on each. A change that came in while the stream opened is sent after it is ready. One that was replayed is not sent again, and any other is sent as often as the feed brings it. A change without a number and a word that the feed lost some are always passed on. The browser hears of no channel but its own.',
    authority:
      "live-streams.spec.ts: 'holds changes heard while it replays, and drops the ones it already sent again'. The generated tests that this one replaces, in live-streams.property.spec.ts (#756): 'replays the missed notices once each, in order and with no gap, before it says it is ready', 'says it is complete exactly when the log still holds every notice the client missed', 'passes on every later notice the feed brings, so a client never misses one silently', 'sends a notice once, unless the feed itself brought it twice', 'sends a client only real notices of the channels it watches' and 'passes on every later notice to a client that resumes from beyond the head'.",
    limits:
      'One browser on two channels, with up to three things that happen while it connects, or four of the changes, answers and sweeps where it is behind. A change up to the last sequence that was not replayed may be sent or not, as the browser has it or fetches everything. Where the log fails, that goes for changes up to the position the browser gave. Keepalives and the end of a stream are in live-streams.spec.ts.',
  },
  owns: [
    'src/platform/live/live-streams.ts#LiveStreams.open',
    'src/platform/live/live-replay.ts#replayOf',
    'src/platform/live/change-notices.ts#messageOfNotice',
    'src/platform/live/change-notices.ts#positionOf',
  ],
  histories: [
    ...STARTS.flatMap((start) =>
      walks(3).map((steps): History => ({ start, steps })),
    ),
    ...STARTS.filter(({ at: [from] }) => from === 1 || from === 2).flatMap(
      (start) =>
        walks(4, RACING)
          .filter((steps) => steps.length > 3)
          .map((steps): History => ({ start, steps })),
    ),
    ...FAR_BEHIND.flatMap((start) =>
      walks(1).map((steps): History => ({ start, steps })),
    ),
  ],
  label: ({ start, steps }) =>
    `${start.says}: ${steps.join('; ') || 'nothing'}`,
  model,
  driver: noting(driver),
  check: (_history, observations, expected): Verdict => {
    const after = seen(observations, 'after');

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'opening',
        'what it missed, and whether that is all',
        seen(observations, 'opening'),
        expected.opening,
      ) ??
      differs(
        'after',
        'every later change, and none twice',
        isHeard(after) ? faultsIn(after, expected.after) : after,
        [],
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it never says that it is ready',
      law: 'what it missed, and whether that is all',
      history: { enumerated: 0 },
      corrupt: saying('opening', []),
    },
    {
      name: 'a later change is not sent',
      law: 'every later change, and none twice',
      history: { enumerated: 0 },
      corrupt: saying('after', []),
    },
    {
      name: 'a change of another channel',
      law: 'every later change, and none twice',
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map(({ checkpoint, value }) => ({
          checkpoint,
          value:
            checkpoint === 'after' && isHeard(value)
              ? [...value, changed(ELSEWHERE, 4, 4)]
              : value,
        })),
    },
  ],
});
