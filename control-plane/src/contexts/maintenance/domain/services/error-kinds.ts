import type { CallOutput } from '@maintenance/domain/value-objects/run-trail';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';

export interface CallError {
  readonly kind: string;
  readonly line: string;
}

type Reader = (line: string) => string | null;

interface Rule {
  readonly reads: Reader;
  readonly takes: 'least' | 'first' | 'last';
}

const ESCAPE = String.fromCharCode(27);

const ANSI = new RegExp(`${ESCAPE}\\[[0-9;]*[A-Za-z]`, 'g');

const FENCE = /^`{3,}\w*$/;

const PREFIXES: readonly RegExp[] = [
  /^#\d+ (?:\d+\.\d+ )?/,
  /^\d+\.\d{3} /,
  /^[│╷╵] ?/,
  /^\[(?:ERROR|INFO)\] ?/,
];

const NOISE: readonly RegExp[] = [
  /^(?:process )?exit(?:ed with)? code:? -?\d+\.?$/i,
  /^> \S/,
  /^RUN v\d/,
  /^FAIL$/,
  /^● Console$/,
  /^(?:code|errno|syscall|address|port|requireStack): /,
  /^at (?:async )?(?:\S+ \(.*\)|\S+:\d+:\d+)/,
  /^(?:npm (?:warn|WARN)\b|warn(?:ing)?\b|\[WARN(?:ING)?\])/i,
  /^(?:Failures|Errors|Failed examples):$/,
  /^(?:\[(?:info|debug|trace|notice)\]|(?:info|debug|trace|notice)\b)/i,
  /^([=_!])\1+ .* \1+$/,
  /^# \S+$/,
];

const WRAPPER: readonly RegExp[] = [
  /^npm (?:error|ERR!)(?: |$)/,
  /^(?:Error: |error )?Command failed with exit code \d+/,
  /\bELIFECYCLE\b/,
  /\bERR_PNPM_RECURSIVE_\w+_FIRST_FAIL\b/,
  /^make(?:\[\d+\])?: \*\*\* /,
  /^error: (?:could not compile|test failed, to rerun)\b/,
  /^Error: Process completed with exit code \d+/,
  /^BUILD FAIL(?:ED|URE)\b/,
  /^FAILURE: Build failed\b/,
  /^Execution failed for task\b/,
  /^COMPILATION ERROR\b/,
  /^Failed to execute goal\b/,
  /^-> \[Help \d+\]$/,
  /^Tests run: \d+, Failures: \d+/,
  /^Please refer to .* for the individual test results/,
  /^To see the full stack trace of the errors\b/,
  /^Re-run Maven\b/,
  /^(?:ERROR: )?failed to solve\b/i,
  /\bdid not complete successfully\b/,
  /^Planning failed\./,
  /^x Build failed in\b/,
  /^error during build:$/,
  /^\[[\w:-]+\] Transform failed with \d+ errors?:$/,
];

const WRAPPER_CODE: readonly RegExp[] = [
  /^npm (?:error|ERR!) code \S+$/,
  /^(?:Error: |error )?Command failed with exit code \d+/,
  /\bELIFECYCLE\b/,
  /^make(?:\[\d+\])?: \*\*\* .* Error \d+$/,
];

const GO_VET_ANALYZERS =
  'appends|asmdecl|assign|atomic|bools|buildtag|cgocall|composites|copylocks|defers|directive|errorsas|framepointer|httpresponse|ifaceassert|loopclosure|lostcancel|nilfunc|printf|shift|sigchanyzer|slog|stdmethods|stringintconv|structtag|testinggoroutine|tests|timeformat|unmarshal|unreachable|unsafeptr|unusedresult';

const CODED_ERROR = /\berror(?:\[[A-Z]{1,4}\d{3,5}\]| [A-Z]{1,4}\d{3,5}):/;

const NPM_CODE = /^npm (?:error|ERR!) code (E[A-Z0-9]+)$/;

const SYSTEM_CODE =
  /\b(?:E(?:ACCES|ADDRINUSE|ADDRNOTAVAIL|AI_AGAIN|CONNABORTED|CONNREFUSED|CONNRESET|EXIST|HOSTUNREACH|ISDIR|MFILE|NETUNREACH|NOENT|NOSPC|NOTDIR|NOTEMPTY|NOTFOUND|PERM|PIPE|ROFS|TIMEDOUT)|ERR_[A-Z0-9_]+)\b/;

const EXCEPTION =
  /^(?:Uncaught )?(?:[A-Za-z_$][\w$]*\.)*[A-Za-z_$][\w$]*(?:Error|Exception)(?: \[[^\]]+\])?(?::|$)|^panic: |^thread '[^']*' panicked at /;

const ERROR_WORD =
  /\b(?:errors?|fatal|fail(?:s|ed|ure|ures)?|panic(?:ked)?|denied|refused|not found|no such|cannot|could not|unable to|invalid)\b/i;

const LOCATION =
  /^(?:\S+?:\d+(?::\d+)?: (?:- )?|\S+?:\d+:\d+ - |\S+?:\[\d+,\d+\] |\S+ \(\d+:\d+\): |\d+:\d+ (?=error ))/;

const BUILD_HEADER = /^error during build:$/;

const GO_COMPILED = /^\S+\.go:\d+:\d+: (.+)$/;

const COUNTED =
  /(?<![\d:.])\b\d+ (?:failed|passed|skipped|errors?|warnings?|failures?|todo)\b/i;

const FAILING_COUNT = /(?<![\d:.])\b[1-9]\d* (?:failed|errors?|failures?)\b/i;

const ZERO_COUNTS = /(?<![\d:.])\b0 (?:failed|errors?|failures?|warnings?)\b/gi;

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

const captured =
  (
    pattern: RegExp,
    kindOf: (found: RegExpExecArray) => string | undefined = (found) =>
      found[1],
  ): Reader =>
  (line) => {
    const found = pattern.exec(line);

    return found === null ? null : (kindOf(found) ?? null);
  };

const firstRead =
  (readers: readonly Reader[]): Reader =>
  (line) => {
    for (const reader of readers) {
      const kind = reader(line);

      if (kind !== null) {
        return kind;
      }
    }

    return null;
  };

const FAILED_TEST = firstRead([
  captured(/^(FAIL \S+ > .+)$/),
  captured(/^(● (?!Console$|Test suite failed to run$).+)$/),
  captured(/^((?:FAILED|ERROR) \S+::.+?)(?: - .*)?$/),
  captured(/^(--- FAIL: \S+)(?: \([\d.]+s\))?$/),
  captured(/^(test \S+ \.\.\. FAILED)$/),
  captured(/^(\S+ > .+) FAILED$/),
  captured(/^(\S+) -- Time elapsed: .*<<< (?:FAILURE|ERROR)!$/),
  captured(/^(\S+\(\S+\)) Time elapsed: .*<<< (?:FAILURE|ERROR)!$/),
  captured(
    /^rspec (\S+?)(?::\d+)? # (.+)$/,
    (found) => `rspec ${found[1]} # ${found[2]}`,
  ),
  captured(/^(\(fail\) .+?)(?: \[[\d.]+m?s\])?$/),
  captured(
    /^\d+\) (\[[^\]]+\]) › (\S+?)(?::\d+:\d+)? › (.+?)(?: ─+)?$/,
    (found) => `${found[1]} › ${found[2]} › ${found[3]}`,
  ),
]);

const FAILED_FILE = firstRead([
  captured(/^(FAIL \S+)(?: \[[^\]]*\]| \(?[\d.]+ ?m?s\)?)?$/),
  captured(/^(ERROR \S+\.py)(?: - .*)?$/),
]);

const LINT_RULE = firstRead([
  captured(/^\d+:\d+ error .+ (\S*(?:[-/@]|::)\S*|[A-Z]{1,4}\d{3,4})$/),
  captured(/\[Error\/([^\]]+)\]$/),
  captured(/^\S+:\d+:\d+: ([A-Z]{1,4}\d{3,4}) /),
  captured(/^([A-Z]{1,4}\d{3,4}) (?:\[\*\] )?\S/),
  captured(/^\S+:\d+(?::\d+)?: error: .+ \[([a-z][\w-]*)\]$/),
  captured(/^\S+\.go:\d+(?::\d+)?: .+ \(([a-z][\w-]*)\)$/),
  captured(new RegExp(`^\\S+\\.go:\\d+(?::\\d+)?: (${GO_VET_ANALYZERS}): `)),
  captured(/rust-clippy\/\S*#([a-z_]+)/, (found) => `clippy::${found[1]}`),
]);

const spelled = (line: string): string =>
  line
    .replace(ISO_TIME, 'TIME')
    .replace(UUID, 'ID')
    .replace(SHA, 'SHA')
    .replace(QUOTED, '$1"…"')
    .replace(PATH, '…')
    .replace(NUMBER, 'N');

const locatedOf = (line: string): string => spelled(line.replace(LOCATION, ''));

const isWrapper = (line: string): boolean => matching(WRAPPER, line);

const isSummary = (line: string): boolean => COUNTED.test(line);

const codedErrorOf = (line: string): string | null => {
  const npm = NPM_CODE.exec(line);

  if (npm) {
    return `npm error code ${npm[1]}`;
  }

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
    ? locatedOf(line)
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
  { reads: codedErrorOf, takes: 'first' },
  { reads: exceptionOf, takes: 'last' },
  {
    reads: (line) => {
      const message = GO_COMPILED.exec(line)?.[1];

      return message === undefined ? null : spelled(message);
    },
    takes: 'first',
  },
  { reads: otherErrorOf, takes: 'first' },
  { reads: failingSummaryOf, takes: 'last' },
  { reads: wrapperCodeOf, takes: 'last' },
];

const causesAfterHeaders = (lines: readonly string[]): ReadonlySet<string> => {
  const causes = new Set<string>();
  let afterHeader = false;

  for (const line of lines) {
    if (BUILD_HEADER.test(line)) {
      afterHeader = true;
    } else if (afterHeader && !isWrapper(line)) {
      causes.add(line);
      afterHeader = false;
    }
  }

  return causes;
};

const rulesFor = (lines: readonly string[]): readonly Rule[] => {
  const causes = causesAfterHeaders(lines);

  return [
    { reads: FAILED_TEST, takes: 'least' },
    { reads: FAILED_FILE, takes: 'least' },
    { reads: LINT_RULE, takes: 'least' },
    {
      reads: (line) => (causes.has(line) ? locatedOf(line) : null),
      takes: 'first',
    },
    ...RULES,
  ];
};

const onlyZeroCounts = (line: string): boolean => {
  const counted = line.replace(ZERO_COUNTS, '');

  return counted !== line && !ERROR_WORD.test(counted);
};

const isNoise = (line: string): boolean =>
  matching(NOISE, line) ||
  (isSummary(line) && !FAILING_COUNT.test(line)) ||
  onlyZeroCounts(line);

const withoutPrefixes = (line: string): string =>
  PREFIXES.reduce((rest, prefix) => rest.replace(prefix, ''), line).trim();

export const plainLinesOf = (text: string): string[] =>
  text
    .replace(ANSI, '')
    .split('\n')
    .map((each) => each.replace(/\s+/g, ' ').trim());

const linesOf = (text: string): string[] =>
  plainLinesOf(text)
    .map(withoutPrefixes)
    .filter((each) => each.length > 0 && !FENCE.test(each) && !isNoise(each));

interface Read {
  readonly kind: string;
  readonly line: string;
}

const leastOf = (read: readonly Read[]): Read | undefined =>
  [...read].sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0))[0];

const readBy = (rule: Rule, lines: readonly string[]): Read | null => {
  const read = lines.flatMap((line) => {
    const kind = rule.reads(line);

    return kind === null ? [] : [{ kind, line }];
  });
  const taken =
    rule.takes === 'least'
      ? leastOf(read)
      : rule.takes === 'first'
        ? firstOf(read)
        : itemAt(read, read.length - 1);

  return taken ?? null;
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

  for (const rule of rulesFor(candidates)) {
    const read = readBy(rule, candidates);

    if (read !== null) {
      return read;
    }
  }

  const plain = firstOf(shown);

  return plain === undefined ? null : { kind: spelled(plain), line: plain };
};
