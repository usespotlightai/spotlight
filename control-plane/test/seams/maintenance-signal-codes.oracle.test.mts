// What a station search keeps of the pattern it compares on: a text that reads back as the same signal, or as none.
//
//   the text of a signal          // → that signal
//   a part of it is missing       // → none, rather than a signal that every run shows
//   a share of 0, or below        // → none
import {
  signalCodeOf,
  signalOfCode,
} from '@maintenance/domain/services/pattern-signal';
import type { PatternSignal } from '@maintenance/domain/value-objects/failure-mode';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- A signal, and what became of one part of its text ----

interface Part {
  readonly name: string;
  readonly is: 'text' | 'texts' | 'number' | 'number from 1, or nothing';
}

const SIGNALS: readonly {
  readonly signal: PatternSignal;
  readonly parts: readonly Part[];
}[] = [
  {
    signal: { mode: 'failing-tool-call', failure: '["Bash","npm test","E"]' },
    parts: [{ name: 'failure', is: 'text' }],
  },
  {
    signal: { mode: 'retry-loop', loop: '["Bash","npm test"]', k: 3 },
    parts: [
      { name: 'loop', is: 'text' },
      { name: 'k', is: 'number' },
    ],
  },
  {
    signal: { mode: 'rediscovery', reads: ['docs/a.md', 'docs/b.md'] },
    parts: [{ name: 'reads', is: 'texts' }],
  },
  {
    signal: { mode: 'wasted-order', pair: '["ls","cat"]' },
    parts: [{ name: 'pair', is: 'text' }],
  },
  {
    signal: { mode: 'context-pressure', share: 0.8 },
    parts: [{ name: 'share', is: 'number' }],
  },
  {
    signal: { mode: 'slow-setup', percent: 30 },
    parts: [{ name: 'percent', is: 'number' }],
  },
  {
    signal: { mode: 'cost-outlier', amount: 2.5, currency: 'USD', times: 3 },
    parts: [
      { name: 'amount', is: 'number' },
      { name: 'currency', is: 'text' },
      { name: 'times', is: 'number from 1, or nothing' },
    ],
  },
  {
    signal: { mode: 'judged-claim', claim: 'No mistake', pattern: 'pattern_1' },
    parts: [
      { name: 'claim', is: 'text' },
      { name: 'pattern', is: 'text' },
    ],
  },
];

const VALUES = [
  'missing',
  null,
  true,
  '',
  '  ',
  'other words',
  0,
  -1,
  0.5,
  1,
  7,
  [],
  ['docs/c.md'],
  ['docs/c.md', ''],
  ['docs/c.md', 3],
] as const;

type History =
  | { readonly text: string }
  | { readonly signal: PatternSignal; readonly change: null }
  | {
      readonly signal: PatternSignal;
      readonly change: {
        readonly part: Part;
        readonly to: (typeof VALUES)[number];
      };
    };

const HISTORIES: readonly History[] = [
  ...[
    '',
    'success',
    'null',
    '[]',
    '"cost-outlier"',
    '{}',
    '{"mode":"other"}',
  ].map((text) => ({ text })),
  ...SIGNALS.flatMap(({ signal, parts }) => [
    { signal, change: null },
    ...parts.flatMap((part) =>
      VALUES.map((to) => ({ signal, change: { part, to } })),
    ),
  ]),
];

// ---- The model ----

const fits = (part: Part, value: (typeof VALUES)[number]): boolean => {
  const words = (each: unknown): boolean =>
    each === 'other words' || each === 'docs/c.md';

  switch (part.is) {
    case 'text':
      return words(value);
    case 'texts':
      return Array.isArray(value) && value.length > 0 && value.every(words);
    case 'number':
      return value === 0.5 || value === 1 || value === 7;
    case 'number from 1, or nothing':
      return value === 'missing' || value === 1 || value === 7;
  }
};

const changedText = (
  signal: PatternSignal,
  name: string,
  to: (typeof VALUES)[number],
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(signal).flatMap(([key, value]) => {
      if (key !== name) {
        return [[key, value]];
      }

      return to === 'missing' ? [] : [[key, to]];
    }),
  );

const expectedOf = (history: History): unknown => {
  if ('text' in history) {
    return null;
  }

  const { signal, change } = history;

  if (change === null) {
    return signal;
  }

  return fits(change.part, change.to)
    ? changedText(signal, change.part.name, change.to)
    : null;
};

// ---- The driver ----

const readBack = (history: History): unknown => {
  if ('text' in history) {
    return signalOfCode(history.text);
  }

  const { signal, change } = history;

  return signalOfCode(
    change === null
      ? signalCodeOf(signal)
      : JSON.stringify(changedText(signal, change.part.name, change.to)),
  );
};

oracleProperty({
  id: 'maintenance-signal-codes',
  law: {
    statement:
      'The text that a station search keeps of a signal reads back as the same signal. A text with a part that is missing, empty, of another kind, or a number that is not above 0 reads back as no signal at all. Only how many times its usual cost a pattern was found at may be missing, and it is never below 1.',
    authority:
      "pattern-signal.spec.ts: 'travels as a code that reads back as the same signal, and refuses any other text'.",
    limits:
      'One part changed at a time. A part that Spotlight does not know is not tried.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/pattern-signal.ts#signalOfCode',
    'src/contexts/maintenance/domain/services/pattern-signal.ts#signalOfParsed',
    'src/contexts/maintenance/domain/services/pattern-signal.ts#signalCodeOf',
    'src/contexts/maintenance/domain/services/pattern-signal.ts#isText',
    'src/contexts/maintenance/domain/services/pattern-signal.ts#isCount',
    'src/contexts/maintenance/domain/services/pattern-signal.ts#isRecord',
  ],
  histories: HISTORIES,
  label: (history) => {
    if ('text' in history) {
      return `the text ${JSON.stringify(history.text)}`;
    }

    return history.change === null
      ? `${history.signal.mode}, whole`
      : `${history.signal.mode} with ${history.change.part.name} ${JSON.stringify(history.change.to)}`;
  },
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('signal', readBack(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'signal',
      'the same signal, or none',
      seen(observations, 'signal'),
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
      name: 'an empty text is a signal',
      law: 'the same signal, or none',
      history: { enumerated: 0 },
      corrupt: saying('signal', { mode: 'cost-outlier' }),
    },
  ],
});
