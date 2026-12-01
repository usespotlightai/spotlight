import { cut } from '@maintenance/domain/services/usage-detectors/finding-text';

const MAX_FAILED_TESTS = 10;

const MAX_FAILURE_LINES = 30;

const MAX_LINE = 200;

const MAX_TAIL_LINES = 10;

const MESSAGE_LINES = 3;

const ESCAPE = String.fromCharCode(27);

const ANSI = new RegExp(`${ESCAPE}\\[[0-9;?]*[A-Za-z]`, 'g');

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

const WHY: readonly RegExp[] = [
  /\berror TS\d+\b/,
  /^\s*(?:[A-Z]\w*)?Error\b:?/,
  /\bAssertionError\b/,
  /\btimed out\b/i,
  /^E\s{2,}\S/,
  /^\s*panic:/,
  /^\s*(?:Test Files|Tests)\s+\d+ failed\b/,
  /^=+ .*\bfailed\b.* =+$/,
  /^FAIL\s+\S+\s+[\d.]+s$/,
  /^\s*Tests:\s+\d+ failed\b/,
];

const FRAME = /^\s*(?:\d+\s*)?\|/;

const SEPARATOR = /^\s*[⎯─-]{3,}/;

const plainOf = (output: string): string[] =>
  output
    .replace(ANSI, '')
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

export const checkFailureOf = (output: string): CheckFailure => {
  const lines = plainOf(output);
  const headers = lines.flatMap((line, index) => {
    const name = testOf(line);

    return name === null ? [] : [{ index, name }];
  });
  const tests =
    headers.length > 0
      ? unique(headers.map((each) => each.name))
      : unique(listedTestsOf(lines));
  const kept = new Set<number>([
    ...headers.flatMap((each) => [
      each.index,
      ...messageAfter(lines, each.index),
    ]),
    ...lines.flatMap((line, index) =>
      WHY.some((each) => each.test(line)) ? [index] : [],
    ),
  ]);
  const why = unique(
    [...kept].sort((a, b) => a - b).map((index) => lines[index] ?? ''),
  )
    .filter((each) => each.trim().length > 0)
    .slice(0, MAX_FAILURE_LINES)
    .map(shownLine);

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
    tests: tests.slice(0, MAX_FAILED_TESTS).map(shownLine),
    lines: why,
  };
};
