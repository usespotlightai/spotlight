// What a request that changes something is told of the live changes it caused, so that its browser can wait for them.
//
//   it changes ws_1 twice, numbered 4 and 5    // → workspace:ws_1@5
//   another request changes ws_1 meanwhile, numbered 105    // → still workspace:ws_1@5
import type { SequencedNotice } from '@platform/live/change-notices';
import type { LiveChannel } from '@platform/live/live-feed.port';
import { LiveWrites } from '@platform/live/live-writes';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

interface Publish {
  readonly notices: readonly (readonly [LiveChannel, number | null])[];
  // How many turns its numbers take.
  readonly turns: number;
  // Started by the request, and no part of it.
  readonly outside: boolean;
}

const PUBLISHES = {
  'ws_1 at 4': {
    notices: [['workspace:ws_1', 4]],
    turns: 0,
    outside: false,
  },
  'ws_1 at 9 and 2, user_1 at 1': {
    notices: [
      ['workspace:ws_1', 9],
      ['workspace:ws_1', 2],
      ['person:user_1', 1],
    ],
    turns: 1,
    outside: false,
  },
  'ws_1 at 6, slowly': {
    notices: [['workspace:ws_1', 6]],
    turns: 4,
    outside: false,
  },
  'ws_2 at 7, ws_1 without a number': {
    notices: [
      ['workspace:ws_2', 7],
      ['workspace:ws_1', null],
    ],
    turns: 0,
    outside: false,
  },
  'user_1 without a number': {
    notices: [['person:user_1', null]],
    turns: 2,
    outside: false,
  },
  nothing: { notices: [], turns: 0, outside: false },
  'ws_1 at 30, outside': {
    notices: [['workspace:ws_1', 30]],
    turns: 0,
    outside: true,
  },
} as const satisfies Record<string, Publish>;

type Named = keyof typeof PUBLISHES;

const NAMES: readonly Named[] = [
  'ws_1 at 4',
  'ws_1 at 9 and 2, user_1 at 1',
  'ws_1 at 6, slowly',
  'ws_2 at 7, ws_1 without a number',
  'user_1 without a number',
  'nothing',
  'ws_1 at 30, outside',
];

type Request = readonly Named[];

const REQUESTS: readonly Request[] = sequences(NAMES, 2);

// The numbers of each request are its own, so that one that is told of another's shows it.
const numbered = (sequence: number, request: number): number =>
  sequence + request * 100;

const turned = async (turns: number): Promise<void> => {
  for (let each = 0; each < turns; each += 1) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
};

const served = async (request: Request, at: number): Promise<string | null> => {
  const published: Promise<readonly SequencedNotice[]>[] = [];

  await LiveWrites.within(published, async () => {
    await turned(at % 3);

    for (const name of request) {
      const { notices, turns, outside }: Publish = PUBLISHES[name];
      const numbers = turned(turns).then(() =>
        notices.map(([channel, sequence]) => ({
          channel,
          topic: 'task',
          ids: {},
          sequence: sequence === null ? null : numbered(sequence, at),
        })),
      );

      if (outside) {
        LiveWrites.outside(() => {
          LiveWrites.track(numbers);
        });
      } else {
        LiveWrites.track(numbers);
      }

      await turned(1);
    }
  });

  return LiveWrites.headerOf(published);
};

oracleProperty({
  id: 'live-write-headers',
  law: {
    statement:
      'A request is told, for each channel it changed, the last sequence of its own changes there, whatever order their numbers come in. It is told nothing of a change without a number, of work it only started, or of any other request that is served at the same time, and nothing at all when that leaves no channel.',
    authority:
      "live-writes.spec.ts: 'gives the last sequence of each channel a write published on', 'gives nothing when a write published no numbered change' and 'keeps work started outside a write out of its sequences'.",
    limits:
      'Requests of up to two publications, two at a time, and once all of them together. Numbers that take longer than a second are in live-writes.spec.ts. The order of the channels is not said.',
  },
  owns: [
    'src/platform/live/live-writes.ts#LiveWrites.within',
    'src/platform/live/live-writes.ts#LiveWrites.outside',
    'src/platform/live/live-writes.ts#LiveWrites.track',
    'src/platform/live/live-writes.ts#LiveWrites.headerOf',
  ],
  histories: [
    ...REQUESTS.flatMap((one) => REQUESTS.map((other) => [one, other])),
    REQUESTS,
  ],
  label: (requests) =>
    requests.length > 2
      ? 'all of them'
      : requests.map((each) => each.join(', then ') || 'none').join(' | '),
  model: (requests) =>
    requests.map((request, at) => {
      const last = new Map<string, number>();

      for (const name of request) {
        const { notices, outside }: Publish = PUBLISHES[name];

        for (const [channel, sequence] of outside ? [] : notices) {
          if (sequence !== null) {
            const before = last.get(channel);
            const number = numbered(sequence, at);

            if (before === undefined || number > before) {
              last.set(channel, number);
            }
          }
        }
      }

      return last.size === 0
        ? null
        : [...last].map(([channel, number]) => `${channel}@${number}`).sort();
    }),
  driver: noting(async (requests, observe) => {
    const headers = await Promise.all(requests.map(served));

    observe(
      'told',
      headers.map((each) => each?.split(',').sort() ?? null),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'told',
      'the last of its own changes on each channel',
      seen(observations, 'told'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: "one is told of another's change",
      law: 'the last of its own changes on each channel',
      history: { enumerated: 0 },
      corrupt: saying('told', [['workspace:ws_1@104'], null]),
    },
  ],
});
