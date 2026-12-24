// What a browser that connects again is sent of the changes it missed, and whether it is told that this is all of them.
//
//   at 3, the log has 4 and 5 up to 5    // → 4, 5, complete
//   at 3, the log has only 5    // → nothing, not complete: it fetches everything again
import type { SequencedNotice } from '@platform/live/change-notices';
import type { LiveChannel } from '@platform/live/live-feed.port';
import { replayOf } from '@platform/live/live-replay';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const CHANNELS: readonly LiveChannel[] = [
  'workspace:ws_1',
  'workspace:ws_2',
  'person:user_1',
];

const upTo = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

// Where the browser is on a channel, what the channel's last change is, and which later ones the log still has.
interface Case {
  readonly says: string;
  readonly from: number | null;
  readonly head: number;
  readonly has: readonly number[];
}

const CASES: readonly Case[] = [
  { says: 'never connected, nothing yet', from: null, head: 0, has: [] },
  { says: 'never connected, 3 so far', from: null, head: 3, has: [] },
  { says: 'at 0, nothing yet', from: 0, head: 0, has: [] },
  { says: 'at the last', from: 5, head: 5, has: [] },
  { says: 'one behind', from: 4, head: 5, has: [5] },
  { says: 'three behind', from: 2, head: 5, has: [3, 4, 5] },
  { says: 'the first it missed is gone', from: 2, head: 5, has: [4, 5] },
  { says: 'one in the middle is gone', from: 2, head: 5, has: [3, 5] },
  { says: 'the last is gone', from: 2, head: 5, has: [3, 4] },
  { says: 'all it missed are gone', from: 2, head: 5, has: [] },
  { says: 'past the last', from: 6, head: 5, has: [] },
  { says: '1000 behind', from: 2, head: 1_002, has: upTo(3, 1_002) },
  { says: '1001 behind', from: 2, head: 1_003, has: upTo(3, 1_003) },
  {
    says: '1001 behind, and the log gives 1000',
    from: 2,
    head: 1_003,
    has: upTo(3, 1_002),
  },
];

const LONGEST_REPLAY = 1_000;

const noticeOf = (channel: LiveChannel, sequence: number): SequencedNotice => ({
  channel,
  topic: `change ${sequence}`,
  ids: { at: channel },
  sequence,
});

const LOGS = new Map(
  CASES.map((each) => [
    each,
    new Map(
      CHANNELS.map((channel) => [
        channel,
        {
          head: each.head,
          after: each.has.map((sequence) => noticeOf(channel, sequence)),
        },
      ]),
    ),
  ]),
);

// Notices that follow each other read as one stretch. One that is not as the log has it stands out.
const stretches = (notices: readonly SequencedNotice[]): string[] => {
  const found: { channel: string; first: number; last: number }[] = [];
  const odd: string[] = [];

  for (const notice of notices) {
    const { channel, topic, ids, sequence } = notice;
    const before = found.length > 0 ? found[found.length - 1] : null;

    if (
      sequence === null ||
      topic !== `change ${sequence}` ||
      ids.at !== channel
    ) {
      odd.push(JSON.stringify(notice));
    } else if (before?.channel === channel && before.last + 1 === sequence) {
      before.last = sequence;
    } else {
      found.push({ channel, first: sequence, last: sequence });
    }
  }

  return [
    ...found.map(
      ({ channel, first, last }) => `${channel} ${first} to ${last}`,
    ),
    ...odd,
  ];
};

const holdsAll = ({ from, head, has }: Case): boolean =>
  from !== null &&
  from <= head &&
  head - from <= LONGEST_REPLAY &&
  upTo(from + 1, head).every((sequence) => has.includes(sequence));

oracleProperty({
  id: 'live-replays',
  law: {
    statement:
      'A browser that connects again is sent, for each channel, every change after its position, once and in order, but only where the log still has all of them and there are at most 1,000. It is told that this is everything exactly when that holds for every channel. It always gets the last sequence of every channel.',
    authority:
      "live-replay.spec.ts, at replayOf: 'sends every change after the sequences given' and 'is not complete when a channel has no sequence or lost changes'. REPLAY_LIMIT in live-replay.ts is the 1,000.",
    limits:
      'Three channels. The log gives the changes of a channel in order, as LiveNoticeLogPort does.',
  },
  owns: ['src/platform/live/live-replay.ts#replayOf'],
  histories: CASES.flatMap((_, one) =>
    CASES.flatMap((__, two) => CASES.map((___, three) => [one, two, three])),
  ),
  label: (history) => history.map((each) => CASES[each].says).join('; '),
  resolve: (history: readonly number[]) => history.map((each) => CASES[each]),
  model: (cases) => ({
    complete: cases.every(holdsAll),
    sent: cases.flatMap((each, at) =>
      each.from !== null && holdsAll(each) && each.from < each.head
        ? [`${CHANNELS[at]} ${each.from + 1} to ${each.head}`]
        : [],
    ),
    heads: Object.fromEntries(
      cases.map(({ head }, at) => [CHANNELS[at], head]),
    ),
  }),
  driver: noting((cases, observe) => {
    const replay = replayOf(
      CHANNELS,
      new Map(
        cases.flatMap(({ from }, at) =>
          from === null ? [] : [[CHANNELS[at], from] as const],
        ),
      ),
      new Map(
        cases.flatMap((each, at) => {
          const log = LOGS.get(each)?.get(CHANNELS[at]);

          return log ? [[CHANNELS[at], log] as const] : [];
        }),
      ),
    );

    observe('complete', replay.complete);
    observe('sent', stretches(replay.notices));
    observe('heads', replay.heads);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'complete',
      'complete exactly when the log has all it missed',
      seen(observations, 'complete'),
      expected.complete,
    ) ??
    differs(
      'sent',
      'each missed change once and in order',
      seen(observations, 'sent'),
      expected.sent,
    ) ??
    differs(
      'heads',
      'the last sequence of every channel',
      seen(observations, 'heads'),
      expected.heads,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it says that is everything to one that never connected',
      law: 'complete exactly when the log has all it missed',
      history: { enumerated: 0 },
      corrupt: saying('complete', true),
    },
    {
      name: 'a change that it did not miss',
      law: 'each missed change once and in order',
      history: { enumerated: 0 },
      corrupt: saying('sent', ['workspace:ws_1 1 to 1']),
    },
    {
      name: 'no last sequences',
      law: 'the last sequence of every channel',
      history: { enumerated: 0 },
      corrupt: saying('heads', {}),
    },
  ],
});
