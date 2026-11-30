import type { CallOutput } from '@maintenance/domain/value-objects/run-trail';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';

export interface CallError {
  readonly kind: string;
  readonly line: string;
}

interface Rule {
  readonly reads: (line: string) => string | null;
  readonly takes: 'first' | 'last';
}

const ESCAPE = String.fromCharCode(27);

const ANSI = new RegExp(`${ESCAPE}\\[[0-9;]*[A-Za-z]`, 'g');

const FENCE = /^`{3,}\w*$/;

const NOISE: readonly RegExp[] = [
  /^(?:process )?exit(?:ed with)? code:? -?\d+\.?$/i,
  /^> \S/,
  /^RUN v\d/,
  /^FAIL$/,
  /^● Console$/,
  /^(?:code|errno|syscall|address|port|requireStack): /,
  /^at (?:async )?(?:\S+ \(.*\)|\S+:\d+:\d+)/,
];

const WRAPPER: readonly RegExp[] = [
  /^npm (?:error|ERR!)(?: |$)/,
  /^(?:Error: |error )?Command failed with exit code \d+/,
  /\bELIFECYCLE\b/,
  /\bERR_PNPM_RECURSIVE_\w+_FIRST_FAIL\b/,
  /^make(?:\[\d+\])?: \*\*\* /,
  /^error: (?:could not compile|test failed, to rerun)\b/,
  /^Error: Process completed with exit code \d+/,
];

const WRAPPER_CODE: readonly RegExp[] = [
  /^npm (?:error|ERR!) code \S+$/,
  /^(?:Error: |error )?Command failed with exit code \d+/,
  /\bELIFECYCLE\b/,
  /^make(?:\[\d+\])?: \*\*\* .* Error \d+$/,
];

const FAILED_TEST: readonly RegExp[] = [
  /^(FAIL \S+ > .+)$/,
  /^(● (?!Console$|Test suite failed to run$).+)$/,
  /^(FAILED \S+::.+?)(?: - .*)?$/,
  /^(--- FAIL: \S+)(?: \([\d.]+s\))?$/,
  /^(test \S+ \.\.\. FAILED)$/,
];

const FAILED_FILE: readonly RegExp[] = [
  /^(FAIL \S+)(?: \[[^\]]*\]| \(?[\d.]+ ?m?s\)?)?$/,
  /^(ERROR \S+\.py)(?: - .*)?$/,
];

const CODED_ERROR = /\berror(?:\[[A-Z]{1,4}\d{3,5}\]| [A-Z]{1,4}\d{3,5}):/;

const SYSTEM_CODE =
  /\b(?:E(?:ACCES|ADDRINUSE|ADDRNOTAVAIL|AI_AGAIN|CONNABORTED|CONNREFUSED|CONNRESET|EXIST|HOSTUNREACH|ISDIR|MFILE|NETUNREACH|NOENT|NOSPC|NOTDIR|NOTEMPTY|NOTFOUND|PERM|PIPE|ROFS|TIMEDOUT)|ERR_[A-Z0-9_]+)\b/;

const EXCEPTION =
  /^(?:Uncaught )?(?:[A-Za-z_$][\w$]*\.)*[A-Za-z_$][\w$]*(?:Error|Exception)(?: \[[^\]]+\])?(?::|$)|^panic: |^thread '[^']*' panicked at /;

const ERROR_WORD =
  /\b(?:errors?|fatal|fail(?:s|ed|ure|ures)?|panic(?:ked)?|denied|refused|not found|no such|cannot|could not|unable to|invalid)\b/i;

const COUNTED =
  /\b\d+ (?:failed|passed|skipped|errors?|warnings?|failures?|todo)\b/i;

const FAILING_COUNT = /\b[1-9]\d* (?:failed|errors?|failures?)\b/i;

const ZERO_COUNTS = /\b0 (?:failed|errors?|failures?|warnings?)\b/gi;

const SUMMARY_LABEL = /^[^\d]*/;

const ISO_TIME =
  /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;

const UUID =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

const SHA = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi;

const QUOTED = /(^|[\s(:=,[])(["'`])[^"'`\n]*\2/g;

const PATH = /[\w.@~-]*\/[\w.@~/-]*/g;

const NUMBER = /\b\d+(?:\.\d+)*(?:ms|s|m|h|kb|mb|gb)?\b/gi;

const matching = (patterns: readonly RegExp[], line: string): boolean =>
  patterns.some((each) => each.test(line));

const capturedBy = (
  patterns: readonly RegExp[],
  line: string,
): string | null => {
  for (const pattern of patterns) {
    const found = pattern.exec(line)?.[1];

    if (found !== undefined) {
      return found;
    }
  }

  return null;
};

const spelled = (line: string): string =>
  line
    .replace(ISO_TIME, 'TIME')
    .replace(UUID, 'ID')
    .replace(SHA, 'SHA')
    .replace(QUOTED, '$1"…"')
    .replace(PATH, '…')
    .replace(NUMBER, 'N');

const isWrapper = (line: string): boolean => matching(WRAPPER, line);

const isSummary = (line: string): boolean => COUNTED.test(line);

const codedErrorOf = (line: string): string | null => {
  if (isWrapper(line)) {
    return null;
  }

  const coded = CODED_ERROR.exec(line);

  if (coded) {
    return spelled(line.slice(coded.index));
  }

  return SYSTEM_CODE.test(line) ? spelled(line) : null;
};

const exceptionOf = (line: string): string | null =>
  EXCEPTION.test(line) && !isWrapper(line) ? spelled(line) : null;

const otherErrorOf = (line: string): string | null =>
  ERROR_WORD.test(line) && !isWrapper(line) && !isSummary(line)
    ? spelled(line)
    : null;

const failingSummaryOf = (line: string): string | null => {
  if (!FAILING_COUNT.test(line)) {
    return null;
  }

  const label = (SUMMARY_LABEL.exec(line)?.[0] ?? '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return `${label} failed`.trim();
};

const wrapperCodeOf = (line: string): string | null =>
  matching(WRAPPER_CODE, line)
    ? spelled(line.replace(/^npm ERR!/, 'npm error'))
    : null;

const RULES: readonly Rule[] = [
  { reads: (line) => capturedBy(FAILED_TEST, line), takes: 'first' },
  { reads: (line) => capturedBy(FAILED_FILE, line), takes: 'first' },
  { reads: codedErrorOf, takes: 'first' },
  { reads: exceptionOf, takes: 'last' },
  { reads: otherErrorOf, takes: 'last' },
  { reads: failingSummaryOf, takes: 'last' },
  { reads: wrapperCodeOf, takes: 'last' },
];

const onlyZeroCounts = (line: string): boolean => {
  const counted = line.replace(ZERO_COUNTS, '');

  return counted !== line && !ERROR_WORD.test(counted);
};

const isNoise = (line: string): boolean =>
  matching(NOISE, line) ||
  (isSummary(line) && !FAILING_COUNT.test(line)) ||
  onlyZeroCounts(line);

const linesOf = (text: string): string[] =>
  text
    .replace(ANSI, '')
    .split('\n')
    .map((each) => each.replace(/\s+/g, ' ').trim())
    .filter((each) => each.length > 0 && !FENCE.test(each) && !isNoise(each));

const readBy = (rule: Rule, lines: readonly string[]): CallError | null => {
  const read = lines.flatMap((line) => {
    const kind = rule.reads(line);

    return kind === null ? [] : [{ kind, line }];
  });

  return (
    (rule.takes === 'first' ? firstOf(read) : itemAt(read, read.length - 1)) ??
    null
  );
};

export const callErrorOf = (output: CallOutput | null): CallError | null => {
  if (output === null) {
    return null;
  }

  const shown = linesOf(`${output.head}\n${output.tail}`);
  const candidates =
    output.failureLines.length > 0
      ? linesOf(output.failureLines.join('\n'))
      : shown;

  for (const rule of RULES) {
    const read = readBy(rule, candidates);

    if (read !== null) {
      return read;
    }
  }

  const plain = firstOf(shown);

  return plain === undefined ? null : { kind: spelled(plain), line: plain };
};
