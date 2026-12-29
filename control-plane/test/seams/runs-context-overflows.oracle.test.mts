// Which harness errors say that the context overflowed, whatever stands before and after the words that say so.
//
//   'Internal error: Prompt is too long'        // → an overflow
//   400 characters of text, 'Prompt is too long'  // → not a harness error, so none
import { isContextOverflow } from '@runs/infrastructure/journal/context-overflow';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const LONGEST = 400;

// What Claude Code and Codex say, and what only looks like it.
const WORDS: readonly (readonly [words: string, overflows: boolean])[] = [
  ['Prompt is too long', true],
  ['prompt is too long: 213456 tokens > 200000 maximum', true],
  [
    'input length and `max_tokens` exceed context limit: 180000 + 64000 > 200000',
    true,
  ],
  ["Codex ran out of room in the model's context window.", true],
  ['context_length_exceeded', true],
  ["This model's maximum context length is 128000 tokens.", true],
  ['Your input exceeds the context window of this model.', true],
  ['The tool output was too long to show', false],
  ['max_tokens', false],
  ['529 Overloaded', false],
  ["You've hit your weekly limit", false],
  ['', false],
];

const BEFORE = [
  '',
  ':',
  ': ',
  ' : ',
  'Internal error: ',
  'API Error: 400 ',
  'stream error: ',
  'Error while the agent of this run worked: ',
  'one: two: three: ',
  'The agent wrote:\n',
] as const;

const AFTER = ['', '.', ' (request 1)', ' Try again.', '\nThe agent went on.'];

const CASES = {
  'as written': (text: string) => text,
  'in lower case': (text: string) => text.toLowerCase(),
  'in upper case': (text: string) => text.toUpperCase(),
} as const;

type Case = keyof typeof CASES;

interface History {
  readonly before: string;
  readonly words: string;
  readonly overflows: boolean;
  readonly after: string;
  readonly written: Case;
  // Filled up in front to this many characters.
  readonly length: number | null;
}

const errorOf = (history: History): string => {
  const { before, words, after, written, length } = history;
  const error = CASES[written](`${before}${words}${after}`);

  return length === null
    ? error
    : `${' '.repeat(length - error.length)}${error}`;
};

const WRITTEN: readonly Case[] = [
  'as written',
  'in lower case',
  'in upper case',
];

oracleProperty({
  id: 'runs-context-overflows',
  law: {
    statement:
      'A harness error of one line and at most 400 characters that says the context overflowed, in the words of Claude Code or Codex and in any case, counts as an overflow, whatever stands before and after those words. A longer text, one of more lines, or an error without those words does not.',
    authority:
      "context-overflow.ts: 'A harness error is one short line. Longer text, or text on more than one line, is not one: it may be the agent's own words quoting the error.' context-overflow.spec.ts: the errors it recognises and those it does not, and the test this one replaces, 'recognises the overflow whatever the harness puts before it'.",
    limits:
      'The words are examples of each error. What stands before them ends with a space, a colon or a line break.',
  },
  owns: [
    'src/contexts/runs/infrastructure/journal/context-overflow.ts#isContextOverflow',
  ],
  histories: WORDS.flatMap(([words, overflows]) =>
    BEFORE.flatMap((before) =>
      AFTER.flatMap((after) =>
        WRITTEN.flatMap((written) =>
          [null, LONGEST, LONGEST + 1].map((length): History => ({
            before,
            words,
            overflows,
            after,
            written,
            length,
          })),
        ),
      ),
    ),
  ),
  label: ({ written, length, before, words, after }) =>
    `${JSON.stringify(`${before}${words}${after}`)} ${written}${length === null ? '' : `, ${length} long`}`,
  resolve: (history: History) => history,
  model: ({ overflows, before, after, length }) =>
    overflows && length !== LONGEST + 1 && !`${before}${after}`.includes('\n'),
  driver: noting((history, observe) => {
    observe('overflow', isContextOverflow(errorOf(history)));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'overflow',
      'one short line that says so',
      seen(observations, 'overflow'),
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
      name: 'it does not recognise the error',
      law: 'one short line that says so',
      history: { enumerated: 0 },
      corrupt: saying('overflow', false),
    },
  ],
});
