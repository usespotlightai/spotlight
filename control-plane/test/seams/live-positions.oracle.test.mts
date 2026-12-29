// What Spotlight reads of the positions that a browser sends when it connects again.
//
//   since=workspace:ws_1@12,person:user_1@3    // → 12 and 3
//   since=workspace:ws_1@    // no sequence → nothing
//   since=workspace:ws_9@4    // not a channel of theirs → nothing
import type { LiveChannel } from '@platform/live/live-feed.port';
import { sinceOf } from '@platform/live/live-replay';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const WATCHED: readonly LiveChannel[] = [
  'workspace:ws_1',
  'workspace:ws_2',
  'person:user_1',
  'person:someone@example.com',
];

// Each value, and the position it gives, if any.
const PARTS = [
  { says: 'workspace:ws_1@0', gives: ['workspace:ws_1', 0] },
  { says: 'workspace:ws_2@12', gives: ['workspace:ws_2', 12] },
  {
    says: 'person:user_1@9007199254740991',
    gives: ['person:user_1', 9007199254740991],
  },
  {
    says: 'person:someone@example.com@3',
    gives: ['person:someone@example.com', 3],
  },
  { says: 'workspace:ws_9@4', gives: null },
  { says: 'workspace:ws_1@-1', gives: null },
  { says: 'workspace:ws_2@x', gives: null },
  { says: 'workspace:ws_1@', gives: null },
  { says: 'person:user_1@ ', gives: null },
  { says: 'person:user_1@1.5', gives: null },
  { says: '@3', gives: null },
  { says: 'nonsense', gives: null },
  { says: '', gives: null },
] as const;

type Part = (typeof PARTS)[number];

interface History {
  readonly parts: readonly Part[];
  // Whether a new value begins before each part but the first.
  readonly split: readonly boolean[];
}

// Every order of up to that many of the parts, none twice.
const chosen = (most: number): (readonly number[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...PARTS.flatMap((_, index) =>
          chosen(most - 1)
            .filter((rest) => !rest.includes(index))
            .map((rest) => [index, ...rest]),
        ),
      ];

const splits = (most: number): (readonly boolean[])[] =>
  most <= 0
    ? [[]]
    : splits(most - 1).flatMap((each) => [
        [...each, false],
        [...each, true],
      ]);

const valuesOf = ({ parts, split }: History): string[] => {
  const values: string[] = [];

  parts.forEach(({ says }, index) => {
    if (index === 0 || split[index - 1]) {
      values.push(says);
    } else {
      values[values.length - 1] += `,${says}`;
    }
  });

  return values;
};

oracleProperty({
  id: 'live-positions',
  law: {
    statement:
      'Every position given on a channel that the person watches is read as it was given, however the positions are ordered and spread over the values. Anything else is passed over, and does not spoil the others: a channel they do not watch, a sequence that is not a whole number from 0 on or is left out, or no position at all.',
    authority:
      "live-replay.spec.ts, at sinceOf: 'reads the sequences of watched channels and drops the rest' and 'reads no position where nothing follows the @, and keeps an earlier one'.",
    limits:
      'One position for each channel. How a number that is not in plain digits is read is not said.',
  },
  owns: ['src/platform/live/live-replay.ts#sinceOf'],
  histories: [
    ...chosen(3).flatMap((order) =>
      splits(order.length - 1).map((split): History => ({
        parts: order.map((index) => PARTS[index]),
        split,
      })),
    ),
    // All of them, beginning at each.
    ...PARTS.flatMap((_, first) =>
      [false, true].map((apart): History => ({
        parts: [...PARTS.slice(first), ...PARTS.slice(0, first)],
        split: PARTS.slice(1).map((__, index) => apart || index % 3 === 0),
      })),
    ),
  ],
  label: (history) => JSON.stringify(valuesOf(history)),
  model: ({ parts }) =>
    Object.fromEntries(parts.flatMap(({ gives }) => (gives ? [gives] : []))),
  driver: noting((history, observe) => {
    observe('read', Object.fromEntries(sinceOf(valuesOf(history), WATCHED)));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'read',
      'every position given, and nothing else',
      seen(observations, 'read'),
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
      name: 'a position nobody gave',
      law: 'every position given, and nothing else',
      history: { enumerated: 0 },
      corrupt: saying('read', { 'workspace:ws_9': 4 }),
    },
  ],
});
