import { cut } from '@shared-kernel/domain/cut';

const MAX_FAILED_TESTS = 10;

const MAX_FAILURE_LINES = 30;

const MAX_LINE = 200;

const MAX_TAIL_LINES = 10;

const MESSAGE_LINES = 3;

const ESCAPE = String.fromCharCode(27);

const BELL = String.fromCharCode(7);

// The forms of ECMA-48. A string, such as the address of a link, ends in a bell or in an escape and a backslash; one that does
// not end on its line loses only its first two characters, so that no text goes with it.
const ESCAPE_CODES = new RegExp(
  [
    `${ESCAPE}[\\]PX^_][^${BELL}${ESCAPE}\\r\\n]*(?:${BELL}|${ESCAPE}\\\\)`,
    `${ESCAPE}\\[[0-?]*[ -/]*[@-~]?`,
    `${ESCAPE}[ -/]*[0-~]?`,
  ].join('|'),
  'g',
);

export type CheckFailure =
  | {
      readonly kind: 'shown';
      readonly tests: readonly string[];
      readonly lines: readonly string[];
    }
  | { readonly kind: 'unshown'; readonly tail: readonly string[] };

const TEST_HEADERS: readonly RegExp[] = [
  /^\s*FAIL\s+(\S.*\s(?:>|›)\s.*)$/,
  /^\s*●\s+(\S.*\s›\s.*)$/,
  /^FAILED\s+(\S+::\S+)/,
  /^\s*--- FAIL:\s+(\S+)/,
];

const LISTED_TEST = /^\s*[×✗✕]\s+(\S.*?)(?:\s+\d+\s?ms)?$/;

const FAILURE_COUNTS: readonly RegExp[] = [
  /^\s*(?:Test Files|Tests)\s+[1-9]\d* failed\b/,
  /^=+ .*\b[1-9]\d* failed\b.* =+$/,
  /^FAIL\s+\S+\s+[\d.]+s$/,
  /^\s*Tests:\s+[1-9]\d* failed\b/,
];

const FAILURES: readonly RegExp[] = [
  /\berror TS\d+\b/,
  /^E\s{2,}\S/,
  /^\s*panic:/,
];

const ERRORS: readonly RegExp[] = [
  /^\s*(?:[A-Z]\w*)?Error\b:?/,
  /\bAssertionError\b/,
  /\btimed out\b/i,
];

const FRAME = /^\s*(?:\d+\s*)?\|/;

const SEPARATOR = /^\s*[⎯─-]{3,}/;

const plainOf = (output: string): string[] =>
  output
    .replace(ESCAPE_CODES, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((each) => each.replace(/\s+$/, ''));

const testOf = (line: string): string | null => {
  for (const header of TEST_HEADERS) {
    const name = header.exec(line)?.[1]?.trim() ?? '';

    if (name.length > 0) {
      return name;
    }
  }

  return null;
};

const listedTestsOf = (lines: readonly string[]): string[] =>
  lines.flatMap((each) => {
    const name = LISTED_TEST.exec(each)?.[1]?.trim() ?? '';

    return name.length > 0 ? [name] : [];
  });

const messageAfter = (lines: readonly string[], at: number): number[] => {
  const kept: number[] = [];

  for (
    let index = at + 1;
    index < lines.length && kept.length < MESSAGE_LINES;
    index += 1
  ) {
    const line = lines[index] ?? '';

    if (SEPARATOR.test(line) || testOf(line) !== null) {
      break;
    }

    if (line.trim().length > 0 && !FRAME.test(line)) {
      kept.push(index);
    }
  }

  return kept;
};

const unique = (items: readonly string[]): string[] => [...new Set(items)];

const shownLine = (line: string): string =>
  cut(line.trim().replace(/\s+/g, ' '), MAX_LINE);

const shownOnce = (lines: readonly string[]): string[] =>
  unique(lines.filter((each) => each.trim().length > 0).map(shownLine));

const matches = (patterns: readonly RegExp[], line: string): boolean =>
  patterns.some((each) => each.test(line));

const indexesOf = (
  lines: readonly string[],
  patterns: readonly RegExp[],
): number[] =>
  lines.flatMap((line, index) => (matches(patterns, line) ? [index] : []));

export const checkFailureOf = (output: string): CheckFailure => {
  const lines = plainOf(output);
  const headers = lines.flatMap((line, index) => {
    const name = testOf(line);

    return name === null ? [] : [{ index, name }];
  });
  const tests = shownOnce(
    headers.length > 0
      ? headers.map((each) => each.name)
      : listedTestsOf(lines),
  );
  const counts = indexesOf(lines, FAILURE_COUNTS);
  const failures = indexesOf(lines, FAILURES);
  const failed = tests.length > 0 || counts.length > 0 || failures.length > 0;
  const kept = new Set<number>([
    ...headers.flatMap((each) => [
      each.index,
      ...messageAfter(lines, each.index),
    ]),
    ...failures,
    ...(failed ? indexesOf(lines, ERRORS) : []),
  ]);
  const summary = shownOnce(counts.map((index) => lines[index] ?? '')).slice(
    0,
    MAX_FAILURE_LINES,
  );
  const summaryShown = new Set(summary);
  const details = shownOnce(
    [...kept]
      .filter((index) => !counts.includes(index))
      .sort((a, b) => a - b)
      .map((index) => lines[index] ?? ''),
  ).filter((each) => !summaryShown.has(each));
  const why = [
    ...details.slice(0, MAX_FAILURE_LINES - summary.length),
    ...summary,
  ];

  if (tests.length === 0 && why.length === 0) {
    return {
      kind: 'unshown',
      tail: lines
        .filter((each) => each.trim().length > 0)
        .slice(-MAX_TAIL_LINES)
        .map(shownLine),
    };
  }

  return {
    kind: 'shown',
    tests: tests.slice(0, MAX_FAILED_TESTS),
    lines: why,
  };
};
