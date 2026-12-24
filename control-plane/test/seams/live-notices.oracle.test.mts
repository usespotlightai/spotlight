// What is published of the live changes that several requests make at the same time.
//
//   one request changes ws_1 and ws_2, another ws_1    // → each once, on its channel, with the number the log gave it
//   the log cannot number the second    // → it is published all the same, without a number
import type {
  ChangeNotice,
  HeldNotice,
  SequencedNotice,
} from '@platform/live/change-notices';
import type { LiveChannel, LiveMessage } from '@platform/live/live-feed.port';
import { LiveNotices } from '@platform/live/live-notices';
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
      'Every live change is published once, on its own channel, with what it is about and the sequence that the log gave it. When the log cannot number the changes of a request, they are published without a sequence. A channel that the feed refuses does not hold up the others. A request without changes asks the log for nothing.',
    authority:
      "The generated test that this one replaces, in live-streams.property.spec.ts (#756): 'publishes every notice once on its channel, with the sequence the log gave it or none when numbering failed'. That a refused channel does not hold up the others is the code's own, in live-notices.ts.",
    limits:
      'Up to three requests at a time. The order in which they are published is not said.',
  },
  owns: [
    'src/platform/live/live-notices.ts#LiveNotices.publish',
    'src/platform/live/live-notices.ts#LiveNotices.sequenced',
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

    return byTopic(
      numbered.flatMap((request) =>
        REQUESTS[request].map(({ channel, topic, ids }) => {
          if (unnumbered.includes(request)) {
            return {
              channel,
              message: { type: 'changed', data: { topic, ids, channel } },
            };
          }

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
      ),
    ).filter(({ channel }) => channel !== refused);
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
          hold: async () => [],
          appendLeft: async () => [],
          changes: async () => ({ head: 0, complete: false, notices: [] }),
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

      REQUESTS.forEach((each) => {
        notices.publish(each.map((notice, id) => ({ ...notice, id })));
      });
      await settled();

      for (const request of numbered) {
        const append = waiting.get(REQUESTS[request][0].topic);

        if (unnumbered.includes(request)) {
          answers.set(request, () =>
            append?.reject(new Error('the database is gone')),
          );
          continue;
        }

        const sequenced = (append?.notices ?? []).map(
          ({ id: _id, ...notice }) => {
            const sequence = (last.get(notice.channel) ?? 0) + 1;
            last.set(notice.channel, sequence);

            return { ...notice, sequence };
          },
        );

        answers.set(request, () => append?.resolve(sequenced));
      }

      for (const request of answered) {
        answers.get(request)?.();
        await settled();
      }

      observe('asked', asked);
      observe('published', byTopic(published));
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
      expected,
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
  ],
});
