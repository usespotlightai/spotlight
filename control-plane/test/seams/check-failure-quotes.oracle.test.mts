// What Spotlight quotes of the output of a check: which tests failed, and a few lines that say why.
//
//   40 failed tests    // → the first 10 names, and at most 30 lines
//   nothing failed    // → the last 10 lines
import { checkFailureOf } from '@shared-kernel/domain/services/check-failure';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const MOST_TESTS = 10;
const MOST_LINES = 30;
const LONGEST_LINE = 200;
const LAST_LINES = 10;

const ESCAPE = String.fromCharCode(27);

const coloured = (text: string): string =>
  `${ESCAPE}[1m${ESCAPE}[31m${text}${ESCAPE}[39m${ESCAPE}[0m`;

const BELL = String.fromCharCode(7);

const LINK = 'https://example.com/a;b?c=[1]';

// A link as terminals read it: the address is not shown, the text is. It ends in a bell or in an escape and a backslash.
const linked =
  (end: string) =>
  (text: string): string =>
    `${ESCAPE}]8;;${LINK}${end}${text}${ESCAPE}]8;;${end}`;

// Codes that show nothing: a character set, a key, a curly underline, a saved and restored cursor, a title, a device string.
const SILENT = [
  `${ESCAPE}(B`,
  `${ESCAPE}[1~`,
  `${ESCAPE}[4:3m`,
  `${ESCAPE}7`,
  `${ESCAPE}8`,
  `${ESCAPE}]0;a title${BELL}`,
  `${ESCAPE}P1$r0m${ESCAPE}\\`,
];

const amongCodes = (text: string): string =>
  `${SILENT.join('')}${text}${SILENT.join('')}`;

const counted = (most: number, line: (at: number) => string): string[] =>
  Array.from({ length: most }, (_, index) => line(index + 1));

interface Block {
  // The tests it names with a line of their own, and those it only lists.
  readonly headers?: readonly string[];
  readonly listed?: readonly string[];
  // Whether it shows that something failed.
  readonly failed: boolean;
  readonly lines: readonly string[];
}

const headed = (
  names: readonly string[],
  shown: (line: string) => string = (line) => line,
): Block => ({
  headers: names,
  failed: true,
  lines: names.flatMap((name) => [
    shown(` FAIL  ${name}`),
    'AssertionError: expected 1 to be 2',
    '   12| expect(one).toBe(2)',
    '',
  ]),
});

const listing = (
  names: readonly string[],
  shown: (line: string) => string = (line) => line,
): Block => ({
  listed: names,
  failed: true,
  lines: names.map((name) => shown(`   × ${name} 12ms`)),
});

const SUITE = 'src/a.test.ts > ';

const BLOCKS = {
  'one failed test': headed([`${SUITE}reads`]),
  '11 failed tests, in colour': headed(
    counted(11, (at) => `${SUITE}case ${at}`),
    coloured,
  ),
  'the same failed test 3 times': headed(counted(3, () => `${SUITE}again`)),
  'a failed test with a name of 200': headed([SUITE.padEnd(200, 'x')]),
  '9 failed tests with names of 400': headed(
    counted(9, (at) => `${SUITE}${at} `.padEnd(400, 'y')),
  ),
  '2 failed tests that differ only past 200': headed(
    counted(2, (at) => `${SUITE.padEnd(300, 'z')}${at}`),
  ),
  '2 listed tests': listing(['writes it', 'deletes it']),
  '31 listed tests, long and in colour': listing(
    counted(31, (at) => `listed ${at} `.padEnd(250, 'w')),
    coloured,
  ),
  '31 errors of the compiler': {
    failed: true,
    lines: counted(
      31,
      (at) => `src/a.ts(${at},7): error TS2322: ${'v'.repeat(300)}`,
    ),
  },
  '31 counts of failures': {
    failed: true,
    lines: counted(31, (at) => ` Tests  ${at} failed | 2 passed`),
  },
  '2 failed tests that are links': headed(
    [`${SUITE}opens`, `${SUITE}closes`],
    linked(BELL),
  ),
  '2 listed tests that are links': listing(
    ['follows it', 'leaves it'],
    linked(`${ESCAPE}\\`),
  ),
  'lines among other codes': {
    failed: false,
    lines: [
      amongCodes('it starts'),
      `see ${linked(BELL)('the log')} or ${linked(`${ESCAPE}\\`)('the run')}`,
      amongCodes(''),
    ],
  },
  '12 passing tests': {
    failed: false,
    lines: counted(12, (at) => ` ✓ passes ${at}`),
  },
  'a long line, in colour': {
    failed: false,
    lines: [coloured('u'.repeat(400)), '', '   '],
  },
  'an error that failed nothing': {
    failed: false,
    lines: ['Error: connection refused', '  it timed out'],
  },
  'lines that look like a failure': {
    failed: false,
    lines: [
      '×',
      'FAIL >',
      '● ›',
      '--- FAIL:',
      'FAILED ::',
      ' Tests  0 failed | 3 passed',
      ' 12 | code',
      '⎯⎯⎯⎯⎯',
    ],
  },
} as const satisfies Record<string, Block>;

type Named = keyof typeof BLOCKS;

const NAMES: readonly Named[] = [
  'one failed test',
  '11 failed tests, in colour',
  'the same failed test 3 times',
  'a failed test with a name of 200',
  '9 failed tests with names of 400',
  '2 failed tests that differ only past 200',
  '2 listed tests',
  '31 listed tests, long and in colour',
  '31 errors of the compiler',
  '31 counts of failures',
  '2 failed tests that are links',
  '2 listed tests that are links',
  'lines among other codes',
  '12 passing tests',
  'a long line, in colour',
  'an error that failed nothing',
  'lines that look like a failure',
];

const shortened = (text: string): string =>
  text.length > LONGEST_LINE ? `${text.slice(0, LONGEST_LINE - 2)} …` : text;

// Every code that the outputs here have.
const CODES = [
  ...[1, 31, 39, 0].map((code) => `${ESCAPE}[${code}m`),
  ...[BELL, `${ESCAPE}\\`].flatMap((end) => [
    `${ESCAPE}]8;;${LINK}${end}`,
    `${ESCAPE}]8;;${end}`,
  ]),
  ...SILENT,
];

const withoutCodes = (text: string): string =>
  CODES.reduce((left, code) => left.split(code).join(''), text);

// As it is quoted, once it is short enough.
const plain = (line: string): string =>
  shortened(
    withoutCodes(line)
      .split(' ')
      .filter((word) => word.length > 0)
      .join(' '),
  );

oracleProperty({
  id: 'check-failure-quotes',
  law: {
    statement:
      'Of the output of a check that failed, Spotlight names the first 10 failed tests, each once: those with a line of their own, or else those that are only listed. It quotes at most 30 lines with them. Of an output that shows no failure it quotes the last 10 lines that say something. Whatever it quotes is a line of the output without colours and other escape codes, and of a link only the text, with its spaces made one, and cut if it is longer than 200 characters.',
    authority:
      "check-failure.spec.ts: 'names only the listed failed tests when the runner prints no failure headers', 'keeps the last 10 lines when the output shows no failure', 'names two long tests that read the same once cut only once', 'shows no failure for a passing run that logs an error' and 'keeps the text of a terminal link, and drops its address and every other escape code'. MAX_FAILED_TESTS, MAX_FAILURE_LINES, MAX_TAIL_LINES and MAX_LINE in check-failure.ts are the numbers.",
    limits:
      'Outputs as vitest and the TypeScript compiler write them; check-failure.spec.ts has the other runners, and which lines say why. The escape codes are colours, links, a character set, a key, a curly underline, a saved and restored cursor, a title and a device string, each whole and on one line. No other code is checked, and what is left of a code that was cut off is not said.',
  },
  owns: [
    'src/shared-kernel/domain/services/check-failure.ts#checkFailureOf',
    'src/shared-kernel/domain/services/escape-codes.ts#withoutEscapeCodes',
  ],
  histories: sequences(NAMES, 3),
  label: (names) => names.join(', then ') || 'nothing',
  resolve: (names): readonly Block[] => names.map((name) => BLOCKS[name]),
  model: (blocks) => {
    const headers = blocks.flatMap((each) => each.headers ?? []);
    const names =
      headers.length > 0
        ? headers
        : blocks.flatMap((each) => each.listed ?? []);
    const shown = blocks.some(({ failed }) => failed);
    const lines = blocks.flatMap((each) => each.lines).map(plain);

    return {
      kind: shown ? 'shown' : 'unshown',
      tests: [...new Set(names.map(shortened))].slice(0, MOST_TESTS),
      tail: shown
        ? []
        : lines.filter((line) => line.length > 0).slice(-LAST_LINES),
      lines,
    };
  },
  driver: noting((blocks, observe) => {
    const failure = checkFailureOf(
      blocks.flatMap((each) => each.lines).join('\n'),
    );
    const quoted = failure.kind === 'shown' ? failure.lines : failure.tail;

    observe('named', {
      kind: failure.kind,
      tests: failure.kind === 'shown' ? failure.tests : [],
    });
    observe('tail', failure.kind === 'shown' ? [] : failure.tail);
    observe('too many', Math.max(0, quoted.length - MOST_LINES));
    observe('quoted', quoted);
  }),
  check: (_history, observations, { kind, tests, tail, lines }): Verdict => {
    const quoted = seen(observations, 'quoted');

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs('named', 'which tests failed', seen(observations, 'named'), {
        kind,
        tests,
      }) ??
      differs('tail', 'the last lines', seen(observations, 'tail'), tail) ??
      differs(
        'too many',
        'at most 30 lines',
        seen(observations, 'too many'),
        0,
      ) ??
      differs(
        'quoted',
        'only lines of the output, short and without codes',
        Array.isArray(quoted)
          ? quoted.filter(
              (each: unknown) => !lines.some((line) => line === each),
            )
          : quoted,
        [],
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'a test that did not fail',
      law: 'which tests failed',
      history: { enumerated: 0 },
      corrupt: saying('named', { kind: 'shown', tests: ['reads'] }),
    },
    {
      name: 'a line too many',
      law: 'at most 30 lines',
      history: { enumerated: 0 },
      corrupt: saying('too many', 1),
    },
    {
      name: 'a line that is not there',
      law: 'only lines of the output, short and without codes',
      history: { enumerated: 0 },
      corrupt: saying('quoted', ['Error']),
    },
  ],
});
