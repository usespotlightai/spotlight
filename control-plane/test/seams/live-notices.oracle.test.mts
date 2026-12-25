// What is published of the live changes that several requests make at the same time.
//
//   one request changes ws_1 and ws_2, another ws_1    // → each once, on its channel, with the number the log gave it
//   the log cannot number the second    // → it is published all the same, without a number
//   a request whose changes have numbers    // → it is told the last of them on each channel
//   the log numbers later what was left of it    // → it is published again, with its number
import type {
  ChangeNotice,
  HeldNotice,
  SequencedNotice,
} from '@platform/live/change-notices';
import type { LiveChannel, LiveMessage } from '@platform/live/live-feed.port';
import { LiveNotices } from '@platform/live/live-notices';
import { LiveWrites } from '@platform/live/live-writes';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';
import { QUIET, settled } from './live-stream-in-memory';

const ONE: LiveChannel = 'workspace:ws_1';
const TWO: LiveChannel = 'workspace:ws_2';
const PERSON: LiveChannel = 'person:user_1';

const noticeOf = (
  channel: LiveChannel,
  topic: string,
  ids: ChangeNotice['ids'] = {},
): ChangeNotice => ({ channel, topic, ids });

// What each request changes. Each topic is there once.
const REQUESTS: readonly (readonly ChangeNotice[])[] = [
  [
    noticeOf(ONE, 'first task', { taskId: 'task_1' }),
    noticeOf(TWO, 'first inbox'),
  ],
  [
    noticeOf(ONE, 'second task', { taskId: 'task_2', teamId: 'team_1' }),
    noticeOf(ONE, 'second run'),
    noticeOf(PERSON, 'second chat'),
  ],
  [],
  [noticeOf(TWO, 'fourth task'), noticeOf(ONE, 'fourth run')],
];

const CHANGING = [0, 1, 3] as const;

type Request = (typeof CHANGING)[number];

const isChanging = (request: number): request is Request =>
  CHANGING.some((each) => each === request);

interface History {
  // The order in which the log numbers them, and that in which it answers.
  readonly numbered: readonly Request[];
  readonly answered: readonly Request[];
  readonly unnumbered: readonly Request[];
  // The channel that the feed refuses to publish on.
  readonly refused: LiveChannel | null;
}

const whole = orders(CHANGING).filter(
  (each) => each.length === CHANGING.length,
);

const some = orders(CHANGING).filter((each) =>
  each.every((one, index) => index === 0 || each[index - 1] < one),
);

interface Published {
  readonly channel: LiveChannel;
  readonly message: LiveMessage;
}

const byTopic = (published: readonly Published[]): readonly Published[] =>
  [...published].sort((one, other) =>
    String(one.message.data.topic) < String(other.message.data.topic) ? -1 : 1,
  );

oracleProperty({
  id: 'live-notices',
  law: {
    statement:
      'Every live change is published once, on its own channel, with what it is about and the sequence that the log gave it. When the log cannot number the changes of a request, they are published without a sequence, and once more with one when what was left is numbered. Each request is told the last sequence of its own changes on each channel, and nothing when the log could not number them. A channel that the feed refuses does not hold up the others. A request without changes asks the log for nothing.',
    authority:
      "The generated test that this one replaces, in live-streams.property.spec.ts (#756): 'publishes every notice once on its channel, with the sequence the log gave it or none when numbering failed'. That a request is told its sequences is from live-writes.spec.ts: 'gives the last sequence of each channel a write published on'. That what was left is published once it is numbered is what LiveNotices.publishLeft is for, in live-notices.ts. That a refused channel does not hold up the others is the code's own, in live-notices.ts.",
    limits:
      'Up to three requests at a time. Numbers that take longer than a second are in live-writes.spec.ts: the request is then told nothing. What is left when is for the log and the worker to say. How many it says it published is in live-notices.spec.ts, and which it asks the log for is not said. The order in which they are published is not said.',
  },
  owns: [
    'src/platform/live/live-notices.ts#LiveNotices.publish',
    'src/platform/live/live-notices.ts#LiveNotices.sequenced',
    'src/platform/live/live-notices.ts#LiveNotices.publishLeft',
    'src/platform/live/change-notices.ts#messageOfNotice',
  ],
  histories: whole.flatMap((numbered) =>
    whole.flatMap((answered) =>
      some.flatMap((unnumbered) =>
        [null, ONE, TWO].map((refused): History => ({
          numbered,
          answered,
          unnumbered,
          refused,
        })),
      ),
    ),
  ),
  label: ({ numbered, answered, unnumbered, refused }) =>
    `numbered ${numbered.join()}, answered ${answered.join()}, failing ${unnumbered.join() || 'none'}, refusing ${refused ?? 'none'}`,
  model: ({ numbered, unnumbered, refused }) => {
    const last = new Map<LiveChannel, number>();
    const told = new Map<Request, readonly string[] | null>();

    const published = byTopic(
      numbered.flatMap((request) => {
        const own = new Map<LiveChannel, number>();
        const messages = REQUESTS[request].map(({ channel, topic, ids }) => {
          if (unnumbered.includes(request)) {
            return {
              channel,
              message: { type: 'changed', data: { topic, ids, channel } },
            };
          }

          const sequence = (last.get(channel) ?? 0) + 1;
          last.set(channel, sequence);
          own.set(channel, sequence);

          return {
            channel,
            message: {
              type: 'changed',
              data: { topic, ids, channel, sequence },
            },
          };
        });

        told.set(
          request,
          own.size === 0
            ? null
            : [...own].map(([channel, at]) => `${channel}@${at}`).sort(),
        );

        return messages;
      }),
    ).filter(({ channel }) => channel !== refused);
    const left = unnumbered.flatMap((request) =>
      REQUESTS[request].map(({ channel, topic, ids }) => {
        const sequence = (last.get(channel) ?? 0) + 1;
        last.set(channel, sequence);

        return {
          channel,
          message: {
            type: 'changed',
            data: { topic, ids, channel, sequence },
          },
        };
      }),
    );

    return {
      told: REQUESTS.map((_, request) =>
        isChanging(request) ? (told.get(request) ?? null) : null,
      ),
      published,
      left: byTopic(left.filter(({ channel }) => channel !== refused)),
    };
  },
  driver: noting(
    async ({ numbered, answered, unnumbered, refused }, observe) => {
      const published: Published[] = [];
      const waiting = new Map<
        string,
        {
          readonly notices: readonly HeldNotice[];
          readonly resolve: (notices: readonly SequencedNotice[]) => void;
          readonly reject: (error: Error) => void;
        }
      >();
      const answers = new Map<Request, () => void>();
      const last = new Map<LiveChannel, number>();
      const sequencedOf = (
        changed: readonly ChangeNotice[],
      ): readonly SequencedNotice[] =>
        changed.map(({ channel, topic, ids }) => {
          const sequence = (last.get(channel) ?? 0) + 1;
          last.set(channel, sequence);

          return { channel, topic, ids, sequence };
        });
      let asked = 0;
      const notices = new LiveNotices(
        {
          publish: (channel, message) => {
            if (channel === refused) {
              throw new Error('the feed refuses');
            }

            published.push({ channel, message });
          },
          subscribe: () => () => undefined,
          watched: async () => undefined,
        },
        {
          hold: async (held) => held.map((notice, id) => ({ ...notice, id })),
          appendLeft: async () =>
            unnumbered.flatMap((request) => sequencedOf(REQUESTS[request])),
          changes: async () => ({ head: 0, complete: false, notices: [] }),
          lastNumbered: async () => ({ notices: [], upTo: new Date(0) }),
          append: (appended) => {
            asked += 1;

            return new Promise((resolve, reject) => {
              waiting.set(appended[0].topic, {
                notices: appended,
                resolve,
                reject,
              });
            });
          },
          logs: async () => new Map(),
          prune: async () => 0,
        },
        QUIET,
      );

      const writes: Promise<readonly SequencedNotice[]>[][] = [];

      for (const each of REQUESTS) {
        const held = await notices.hold(each);
        const write: Promise<readonly SequencedNotice[]>[] = [];

        writes.push(write);
        LiveWrites.within(write, () => {
          notices.publish(held);
        });
      }

      await settled();

      for (const request of numbered) {
        const append = waiting.get(REQUESTS[request][0].topic);

        if (unnumbered.includes(request)) {
          answers.set(request, () =>
            append?.reject(new Error('the database is gone')),
          );
          continue;
        }

        const sequenced = sequencedOf(append?.notices ?? []);

        answers.set(request, () => append?.resolve(sequenced));
      }

      for (const request of answered) {
        answers.get(request)?.();
        await settled();
      }

      const headers = await Promise.all(
        writes.map((write) => LiveWrites.headerOf(write)),
      );

      observe('asked', asked);
      observe(
        'told',
        headers.map((each) => each?.split(',').sort() ?? null),
      );
      observe('published', byTopic(published));
      published.length = 0;
      await notices.publishLeft(new Date(0), 100);
      observe('left', byTopic(published));
    },
  ),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'asked',
      'the log is asked once for each request with changes',
      seen(observations, 'asked'),
      CHANGING.length,
    ) ??
    differs(
      'published',
      'each change once, with its number',
      seen(observations, 'published'),
      expected.published,
    ) ??
    differs(
      'told',
      'each request the last sequences of its own changes',
      seen(observations, 'told'),
      expected.told,
    ) ??
    differs(
      'left',
      'what was left once more, with its number',
      seen(observations, 'left'),
      expected.left,
    ) ??
    pass,
  calibrations: [
    {
      name: 'the log is asked for nothing',
      law: 'the log is asked once for each request with changes',
      history: { enumerated: 0 },
      corrupt: saying('asked', 4),
    },
    {
      name: 'nothing is published',
      law: 'each change once, with its number',
      history: { enumerated: 0 },
      corrupt: saying('published', []),
    },
    {
      name: 'no request is told its sequences',
      law: 'each request the last sequences of its own changes',
      history: { enumerated: 0 },
      corrupt: saying('told', [null, null, null, null]),
    },
    {
      name: 'something is left that was not',
      law: 'what was left once more, with its number',
      history: { enumerated: 0 },
      corrupt: saying('left', [{}]),
    },
  ],
});
