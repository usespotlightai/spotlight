import { cut } from '@shared-kernel/domain/cut';
import { itemAt } from '@shared-kernel/domain/item-at';
import { checkFailureOf } from '@shared-kernel/domain/services/check-failure';
import { withoutEscapeCodes } from '@shared-kernel/domain/services/escape-codes';
import { sameRepositoryName } from '@shared-kernel/domain/services/repository-names';
import {
  type ShellStatement,
  shellStatementsOf,
} from '@shared-kernel/domain/services/shell-commands';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { keptBy } from '@work/domain/services/kept-lines';

/** What a hand-over note may claim passes. */
export type ClaimedCheck = 'tests' | 'typecheck';

/** A step of the run's journal, as far as its commands and changes go. */
export interface RanStep {
  readonly index: number;
  readonly kind: string;
  readonly tool: string | null;
  readonly status: string | null;
  readonly text: string;
  readonly input: string | null;
  readonly output: string | null;
  readonly changed: boolean;
}

/** What a hand-over note may claim became of its pull request. */
type ClaimedState = 'merged' | 'closed';

/** A pull request of the task, as Spotlight last saw it on GitHub. */
export interface KnownPullRequest {
  readonly url: PullRequestUrl;
  readonly open: boolean;
  readonly merged: boolean;
}

export type UnbackedClaim =
  | { readonly claim: 'complete'; readonly why: 'no-pull-request' }
  | {
      readonly claim: ClaimedState;
      readonly why: 'pull-request-state';
      readonly pullRequest: string;
      readonly seen: 'open' | 'closed';
    }
  | { readonly claim: ClaimedCheck; readonly why: 'not-run' }
  | {
      readonly claim: ClaimedCheck;
      readonly why: 'changed-after' | 'failed' | 'step-failed';
      readonly command: string;
    }
  | {
      readonly claim: ClaimedCheck;
      readonly why: 'end-unseen';
      readonly command: string;
      /** The check before it, where that one did not pass. */
      readonly failedBefore: string | null;
    }
  | {
      readonly claim: ClaimedCheck;
      readonly why: 'unseen';
      readonly command: string;
      readonly hiddenBy: HiddenStatus;
    };

/** How a command's exit status was kept from the run: piped into another command, or swallowed by `|| true`. */
interface HiddenStatus {
  readonly by: 'pipe' | 'or';
  readonly command: string;
}

const COMMAND_KIND = 'execute';

const CHANGE_KINDS = new Set(['edit', 'delete', 'move']);

const CLAUSES = /(?<=[.!?])\s+|[;\n]+/;

const PASSED =
  /\b(?:pass|passes|passed|passing|green|succeeds?|succeeded)\b(?!-)/;

// A clause about failing, skipping or another place's checks (CI) claims no pass of the run's own.
const DOUBTED =
  /n't\b|\b(?:not|never|cannot|fail\w*|skip\w*|except|flaky|red|ci|github|pipeline)\b/;

// "Merge it once the tests pass" or "make sure the tests pass" hopes for a pass or asks for one.
const HOPED =
  /\b(?:once|until|unless|if|whether|should|will|would|could|ensure|make sure)\b/;

// "Merge it once lint and the tests pass": right before an "and", the hope is for what follows it too.
const HOPE_GOES_ON =
  /\b(?:once|until|unless|if|whether|ensure|make sure)(?:\s+\S+){0,2}\s*$/;

// "It returns 404 if the user is missing, and all tests pass" hopes in one part and claims in the other.
const PARTS = /[,:]\s+/;

// "All tests pass, should I merge?" asks only in its last part.
const ASKS = /\?["')*_\]]*$/;

const CLAIMED: Readonly<Record<ClaimedCheck, RegExp>> = {
  tests:
    /\btests?\b|\btest suite\b|\b(?:pytest|vitest|jest|go test|cargo test)\b/,
  typecheck: /\btype-?check\w*|\btsc\b|\bmypy\b|\bpyright\b/,
};

const SHELLS = new Set(['sh', 'bash', 'zsh']);

const SCRIPT_RUNNERS = new Set(['uv', 'poetry', 'pipenv', 'hatch', 'pdm']);

const WRAPPERS = new Set(['time', 'nice', 'nohup', 'command', 'exec']);

// Their options come before the command they run, and these take a value.
const WRAPPER_OPTIONS_WITH_VALUE: ReadonlyMap<
  string,
  ReadonlySet<string>
> = new Map([
  ['env', new Set(['-u', '--unset', '-C', '--chdir'])],
  ['nice', new Set(['-n', '--adjustment'])],
  ['time', new Set(['-f', '--format', '-o', '--output'])],
  ['timeout', new Set(['-k', '--kill-after', '-s', '--signal'])],
  ['npx', new Set(['-p', '--package'])],
  ['bunx', new Set(['-p', '--package'])],
  ['pnpx', new Set(['-p', '--package'])],
]);

const PACKAGE_RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);

const RUNNER_OPTIONS_WITH_VALUE = new Set([
  '-w',
  '--workspace',
  '--prefix',
  '-C',
  '--dir',
  '--filter',
  '-F',
  '--cwd',
]);

const BINARY_RUNNERS = new Set(['npx', 'bunx', 'pnpx']);

const TEST_SCRIPT = /^(?:test|t|tst)(?::|$)/;

const TYPECHECK_SCRIPT = /^(?:type-?check|check-?types|tsc|types)(?::|$)/;

const TEST_BINARIES = new Set([
  'vitest',
  'jest',
  'mocha',
  'ava',
  'pytest',
  'tox',
  'phpunit',
  'rspec',
]);

const TEST_SUBCOMMANDS = new Set([
  'go',
  'cargo',
  'deno',
  'make',
  'mvn',
  'gradle',
  'dotnet',
]);

const TYPECHECK_BINARIES = new Set(['tsc', 'vue-tsc', 'mypy', 'pyright']);

const MASKING = new Set(['true', ':']);

// These pass the whole output on, so its failures still show.
const PASS_THROUGH = new Set(['tee', 'cat']);

const MAX_COMMAND = 80;

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** The words after a wrapper and its options. */
const wrappedBy = (
  wrapper: string,
  words: readonly string[],
): readonly string[] => {
  const withValue = WRAPPER_OPTIONS_WITH_VALUE.get(wrapper);
  let at = 1;

  while (withValue !== undefined && itemAt(words, at)?.startsWith('-')) {
    at += withValue.has(words[at]) ? 2 : 1;
  }

  return words.slice(at);
};

const programOf = (command: readonly string[]): readonly string[] => {
  let words = command;

  for (;;) {
    const start = words.findIndex((each) => !ASSIGNMENT.test(each));

    words = start === -1 ? [] : words.slice(start);

    const first = itemAt(words, 0);

    if (first === 'env' || (first !== undefined && WRAPPERS.has(first))) {
      words = wrappedBy(first, words);
    } else if (first === 'timeout') {
      words = wrappedBy(first, words).slice(1);
    } else if (first !== undefined && BINARY_RUNNERS.has(first)) {
      words = wrappedBy(first, words);
    } else if (
      (first === 'pnpm' && words[1] === 'exec') ||
      (first !== undefined && SCRIPT_RUNNERS.has(first) && words[1] === 'run')
    ) {
      words = words.slice(2);
    } else {
      return words;
    }
  }
};

const scriptOf = (words: readonly string[]): string | null => {
  const positional: string[] = [];

  for (let at = 1; at < words.length; at += 1) {
    const word = words[at];

    if (word.startsWith('-')) {
      at += RUNNER_OPTIONS_WITH_VALUE.has(word) ? 1 : 0;
    } else {
      positional.push(word);
    }
  }

  const first = itemAt(positional, 0);

  return (
    (first === 'run' || first === 'run-script'
      ? itemAt(positional, 1)
      : first) ?? null
  );
};

const checkOf = (command: readonly string[]): ClaimedCheck | null => {
  const words = programOf(command);
  const first = itemAt(words, 0) ?? '';
  const second = itemAt(words, 1) ?? '';
  const program = first.slice(first.lastIndexOf('/') + 1);

  if (PACKAGE_RUNNERS.has(program)) {
    if (program === 'bun' && second === 'test') {
      return 'tests';
    }

    const script = scriptOf(words) ?? '';

    return TEST_SCRIPT.test(script) || TEST_BINARIES.has(script)
      ? 'tests'
      : TYPECHECK_SCRIPT.test(script) || TYPECHECK_BINARIES.has(script)
        ? 'typecheck'
        : null;
  }
  if (TEST_BINARIES.has(program)) {
    return 'tests';
  }
  if (TYPECHECK_BINARIES.has(program)) {
    return 'typecheck';
  }
  if (
    ((TEST_SUBCOMMANDS.has(program) || program === 'gradlew') &&
      second === 'test') ||
    (program === 'cargo' && second === 'nextest')
  ) {
    return 'tests';
  }
  if (/^python\d*(?:\.\d+)?$/.test(program) && second === '-m') {
    const module = itemAt(words, 2) ?? '';

    return TEST_BINARIES.has(module)
      ? 'tests'
      : TYPECHECK_BINARIES.has(module)
        ? 'typecheck'
        : null;
  }

  return program === 'node' && words.includes('--test') ? 'tests' : null;
};

// Some harnesses write a command's title in backticks.
const unquoted = (title: string): string =>
  /^`[^`]+`$/.test(title) ? title.slice(1, -1) : title;

// A shortened command ends in dots, and so does the whole of `go test ./...`.
const DOTS = /(?:…|\.{3})$/;

const scriptIn = (step: RanStep): string => {
  const title = unquoted(step.text);

  if (step.input !== null) {
    try {
      const parsed: unknown = JSON.parse(step.input);

      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'command' in parsed &&
        typeof parsed.command === 'string' &&
        parsed.command !== ''
      ) {
        // Where the input was shortened, the title still has the whole command.
        return title.startsWith(parsed.command.replace(DOTS, ''))
          ? title
          : parsed.command;
      }
    } catch {
      // A title stands in for an input that is not JSON.
    }
  }

  return title;
};

interface RanCheck {
  readonly step: RanStep;
  readonly command: string;
  /** The check's own words, past wrappers such as `npx` or `timeout`. */
  readonly program: readonly string[];
  readonly hiddenBy: HiddenStatus | null;
  /** The commands a pipe took the output through, past those that pass all of it on, e.g. `tee`. */
  readonly pipedInto: readonly (readonly string[])[];
  /** The exit status the run printed for it, e.g. with `echo rc=${PIPESTATUS[0]}`. */
  readonly printedStatus: number | null;
  /** Whether the step's own status is this command's: nothing but a pipe runs after it. */
  readonly endsStep: boolean;
}

const setsPipefail = (words: readonly string[], on: boolean): boolean => {
  if (words[0] !== 'set' || !words.includes('pipefail')) {
    return on;
  }

  return !words.some((each) => each.startsWith('+'));
};

/** Whether a shell was started with pipefail, as by `bash -eo pipefail -c "…"`. */
const startsWithPipefail = (options: readonly string[]): boolean =>
  options.some(
    (each, at) =>
      each === 'pipefail' && /^-[a-zA-Z]*o$/.test(options[at - 1] ?? ''),
  );

interface Statement extends ShellStatement {
  /** Whether the shell that made its pipe has pipefail on. */
  readonly pipefail: boolean;
  /** Whether it is of an inline `bash -c "…"`. */
  readonly inline: boolean;
}

/** The statements of a script, with those of an inline `bash -c "…"` in place of it. */
const statementsIn = (
  script: string,
  startsOn = false,
  inline = false,
): Statement[] => {
  let pipefail = startsOn;

  return shellStatementsOf(script).flatMap((statement): Statement[] => {
    pipefail = setsPipefail(statement.words, pipefail);

    const own: Statement = { ...statement, pipefail, inline };
    const words = programOf(statement.words);
    const flag = words.findIndex((each) => /^-[a-z]*c$/.test(each));
    const inner = flag > 0 ? itemAt(words, flag + 1) : undefined;

    if (!SHELLS.has(itemAt(words, 0) ?? '') || inner === undefined) {
      return [own];
    }

    const expanded = statementsIn(
      inner,
      startsWithPipefail(words.slice(0, flag)),
      true,
    );

    // What follows the inline shell is of the shell around it.
    return expanded.map((each, at) =>
      at === expanded.length - 1
        ? { ...each, link: own.link, pipefail: own.pipefail }
        : each,
    );
  });
};

const PIPE_STATUS = /\$\{PIPESTATUS\[(\d+|@|\*)\]\}/;

const isAll = (index: string): boolean => index === '@' || index === '*';

const escaped = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The status the run printed for the command at `at` with an `echo` of `${PIPESTATUS[…]}` right after its pipeline,
 * read back from the output.
 */
const printedStatusOf = (
  statements: readonly ShellStatement[],
  at: number,
  output: string,
): number | null => {
  let start = at;

  while (start > 0 && itemAt(statements, start - 1)?.link === 'pipe') {
    start -= 1;
  }

  let end = at;

  while (itemAt(statements, end)?.link === 'pipe') {
    end += 1;
  }

  const echo = itemAt(statements, end + 1)?.words ?? [];
  const stage = at - start;

  if (itemAt(statements, end)?.link !== null || echo[0] !== 'echo') {
    return null;
  }

  const parts = echo.slice(1).join(' ').split(PIPE_STATUS);

  // A bare status could be any line of digits, and a printed line that repeats cannot say which pipeline it is of.
  if (
    parts.length < 3 ||
    parts.every((each, place) => place % 2 === 1 || each.trim() === '')
  ) {
    return null;
  }

  // Between two statuses, something has to tell where the first one ends.
  if (
    parts.some(
      (each, place) =>
        place % 2 === 0 &&
        place > 0 &&
        place < parts.length - 1 &&
        (isAll(parts[place - 1]) || isAll(parts[place + 1])
          ? /^[\d ]*$/
          : /^\d*$/
        ).test(each),
    )
  ) {
    return null;
  }

  const pattern = parts
    .map((each, place) =>
      place % 2 === 0
        ? escaped(each)
        : isAll(each)
          ? '(\\d{1,3}(?: \\d{1,3})*)'
          : '(\\d{1,3})',
    )
    .join('');
  const reads = [...output.matchAll(new RegExp(`^${pattern}$`, 'gm'))];
  const read = reads.length === 1 ? reads[0] : undefined;
  const index = parts.findIndex(
    (each, place) => place % 2 === 1 && (each === String(stage) || isAll(each)),
  );

  if (!read || index === -1) {
    return null;
  }

  const shown = read[(index + 1) / 2] ?? '';
  const statuses = shown.split(' ');
  const status = isAll(parts[index]) ? itemAt(statuses, stage) : shown;

  return status === undefined ? null : Number(status);
};

const stagesAfter = (
  statements: readonly ShellStatement[],
  at: number,
): (readonly string[])[] => {
  const stages: (readonly string[])[] = [];

  for (let place = at; itemAt(statements, place)?.link === 'pipe'; place += 1) {
    const next = itemAt(statements, place + 1);

    if (next) {
      stages.push(next.words);
    }
  }

  return stages;
};

/** What kept the exit status of the check at `at` from the run, if anything did. */
const hiddenStatusOf = (
  statements: readonly Statement[],
  at: number,
): HiddenStatus | null => {
  const stages = stagesAfter(statements, at);
  const end = at + stages.length;
  const hiding = stages
    .map((each) => itemAt(each, 0))
    .find((each) => each !== undefined && !PASS_THROUGH.has(each));

  if (
    hiding !== undefined &&
    statements.slice(at, end).some((each) => !each.pipefail)
  ) {
    return { by: 'pipe', command: hiding };
  }

  const next = itemAt(itemAt(statements, end + 1)?.words ?? [], 0);

  return itemAt(statements, end)?.link === 'or' &&
    next !== undefined &&
    MASKING.has(next)
    ? { by: 'or', command: `|| ${next}` }
    : null;
};

/** The last check of a kind that a step ran. Only that one counts, so a long command is looked through once. */
const lastCheckIn = (step: RanStep, claim: ClaimedCheck): RanCheck | null => {
  const script = scriptIn(step);
  const statements = statementsIn(script);
  const at = statements.reduce(
    (last, each, place) => (checkOf(each.words) === claim ? place : last),
    -1,
  );
  const statement = itemAt(statements, at);

  if (at === -1 || !statement) {
    return null;
  }

  return {
    step,
    command: cut(statement.words.join(' '), MAX_COMMAND),
    program: programOf(statement.words),
    hiddenBy: hiddenStatusOf(statements, at),
    pipedInto: stagesAfter(statements, at).filter(
      (each) => !PASS_THROUGH.has(programOf(each)[0] ?? ''),
    ),
    // In a subshell or an inline shell, PIPESTATUS is of the wrapper, not of the check.
    printedStatus:
      /[()]/.test(script) || statements.some((each) => each.inline)
        ? null
        : printedStatusOf(statements, at, step.output ?? ''),
    endsStep: statements.slice(at, -1).every((each) => each.link === 'pipe'),
  };
};

// What check-failure leaves out: npm's word on a failed script, and a typechecker's count of errors.
const FAILURE_LINES = [
  /^npm (?:error|ERR!) /m,
  /^Found [1-9]\d* errors?\b/m,
  /^[1-9]\d* errors?, \d+ warnings?/m,
  /^\S+:\d+(?::\d+)?: error:/m,
  /:\d+:\d+ - error:/,
  /^[^\S\r\n]*[1-9]\d* failing\b/m,
  /^Test Suites:.*\b[1-9]\d* failed\b/m,
  /^=+ (?=.* =+$).*\b[1-9]\d* errors?\b/m,
  /^[^\S\r\n]*Errors\s+[1-9]\d* errors?\b/m,
  /^test result: FAILED\b/m,
  /^test \S+ \.\.\. FAILED$/m,
  /^not ok\b/m,
  /FATAL ERROR|heap out of memory|Segmentation fault|Traceback \(most recent call last\)/,
];

const failureShownIn = (output: string): boolean => {
  const plain = withoutEscapeCodes(output);

  return (
    checkFailureOf(plain).kind === 'shown' ||
    FAILURE_LINES.some((each) => each.test(plain))
  );
};

// Each kind of check has its own: a suite's summary says nothing of the types, nor "Found 0 errors" of the tests.
const PASS_SUMMARIES: Readonly<Record<ClaimedCheck, readonly RegExp[]>> = {
  tests: [
    /^[^\S\r\n]*Tests:?\s+\d+ passed\b/m,
    /^=+ (?=.* =+$).*\b\d+ passed\b/m,
    /^[^\S\r\n]*\d+ passing\b/m,
    /^ok\s+\S+/m,
    /^test result: ok\./m,
  ],
  typecheck: [
    // While it watches, tsc writes the time before it.
    /(?:^|\] | - )Found 0 errors\b/m,
    /^Success: no issues found\b/m,
    /^0 errors,/m,
  ],
};

const passShownIn = (claim: ClaimedCheck, output: string): boolean => {
  const plain = withoutEscapeCodes(output);

  return PASS_SUMMARIES[claim].some((each) => each.test(plain));
};

// Runners that end their output with one summary of everything they ran, so its last lines show a failure.
const SUMMING_RUNNERS = new Set([
  'vitest',
  'jest',
  'mocha',
  'pytest',
  'tsc',
  'vue-tsc',
  'mypy',
  'pyright',
]);

const DROPPING_OPTIONS =
  /^-[a-zA-Z]*[vcqlLmowx]|^--(?:invert-match|count|quiet|silent|files-with(?:out)?-match(?:es)?|max-count|only-matching|word-regexp|line-regexp)/;

// Lines that name a failure, as each kind of runner prints them.
const FAILURE_SAMPLES: Readonly<Record<string, readonly string[]>> = {
  go: ['FAIL\tgithub.com/acme/probe\t0.1s', '--- FAIL: TestProbe (0.00s)'],
  pytest: [
    'FAILED tests/test_a.py::test_x',
    '=== 1 failed, 2 passed in 0.1s ===',
  ],
  other: ['FAIL  test/a.test.ts', ' Tests  1 failed | 2 passed (3)'],
};

/** Whether a grep let every line that names a failure through: its pattern keeps each failure line the runner prints. */
const keepsFailures = (words: readonly string[], runner: string): boolean => {
  const program = programOf(words);

  if (
    program[0] !== 'grep' ||
    program.some((each) => DROPPING_OPTIONS.test(each))
  ) {
    return false;
  }

  const given = program.filter((_, at) => program[at - 1] === '-e');
  const patterns =
    given.length > 0
      ? given
      : program
          .slice(1)
          .filter((each) => !each.startsWith('-'))
          .slice(0, 1);
  const extended = program.some((each) => /^-[a-zA-Z]*[EP]/.test(each));
  const ignoringCase = program.some((each) =>
    /^-[a-zA-Z]*i|^--ignore-case/.test(each),
  );

  return patterns.some((each) => {
    const keeps = keptBy(each, { extended, ignoringCase });

    return (
      keeps !== null &&
      (FAILURE_SAMPLES[runner] ?? FAILURE_SAMPLES.other).every(keeps)
    );
  });
};

/** The program a check ran, as the runner whose output it is: `npx vitest` is vitest, `npm test` is npm. */
const runnerOf = (program: readonly string[]): string => {
  const first = itemAt(program, 0) ?? '';
  const name = first.slice(first.lastIndexOf('/') + 1);

  return /^python\d*(?:\.\d+)?$/.test(name) && program[1] === '-m'
    ? (itemAt(program, 2) ?? name)
    : name;
};

const DEFAULT_WINDOW = 10;

/** How many last lines a `tail` keeps; null where it is no plain line `tail`. */
const windowOf = (words: readonly string[]): number | null => {
  const program = programOf(words);

  if (program[0] !== 'tail') {
    return null;
  }

  let lines = DEFAULT_WINDOW;

  for (let at = 1; at < program.length; at += 1) {
    const word = program[at];
    const spaced = word === '-n' || word === '--lines';
    const given = spaced
      ? itemAt(program, at + 1)
      : /^(?:-n|--lines=|-)\d+$/.test(word)
        ? word.replace(/^(?:-n|--lines=|-)/, '')
        : word.startsWith('-')
          ? undefined
          : null;

    if (given === undefined || !/^\d+$/.test(given ?? '0')) {
      return null;
    }
    if (given !== null) {
      lines = Number(given);
      at += spaced ? 1 : 0;
    }
  }

  return lines;
};

// Claude Code trims the blank lines that end a command's output (run 698784b1's `tail -8` journalled 7 lines), so a
// window counts as unfilled only with room to spare.
const TRIMMED_LINES = 2;

const linesIn = (output: string): number =>
  output.replace(/(?<!\n)\n+$/, '').split('\n').length;

/** Whether all of the check's output that could name a failure reached the run, though its status did not. */
const wholeOutputOf = (check: RanCheck): boolean => {
  const only =
    check.pipedInto.length === 1 ? itemAt(check.pipedInto, 0) : undefined;
  const window = only === undefined ? null : windowOf(only);

  if (check.hiddenBy?.by === 'or') {
    return check.pipedInto.length === 0;
  }

  return (
    only !== undefined &&
    (keepsFailures(only, runnerOf(check.program)) ||
      (window !== null &&
        linesIn(check.step.output ?? '') + TRIMMED_LINES < window))
  );
};

/** Whether a runner that ends with one summary had its end reach the run: through `tail`, or whole. */
const summaryReached = (check: RanCheck): boolean => {
  const only =
    check.pipedInto.length === 1 ? itemAt(check.pipedInto, 0) : undefined;

  return (
    SUMMING_RUNNERS.has(runnerOf(check.program)) &&
    (check.pipedInto.length === 0 ||
      (only !== undefined && windowOf(only) !== null))
  );
};

/**
 * Whether the output a hidden status left still shows the check's result: no failure in it, and either everything
 * that names a failure reached it, or a runner that ends with one summary showed that summary. A package script such
 * as `npm test` may run several suites, so a cut of its output shows no result for all of them.
 */
const shownAnyway = (claim: ClaimedCheck, check: RanCheck): boolean => {
  // A typechecker that finds nothing says nothing; a script or filter around one says nothing either way.
  const passed =
    (claim === 'typecheck' && SUMMING_RUNNERS.has(runnerOf(check.program))) ||
    passShownIn(claim, check.step.output ?? '');

  return passed && (summaryReached(check) || wholeOutputOf(check));
};

const isCommand = (step: RanStep): boolean =>
  step.kind === 'tool' && step.tool === COMMAND_KIND;

// An edit that failed left the files as they were.
const isChange = (step: RanStep): boolean =>
  step.kind === 'tool' &&
  step.status !== 'failed' &&
  (step.changed || (step.tool !== null && CHANGE_KINDS.has(step.tool)));

// What a part of a clause says without the passes it hopes for. "The tests pass if CI is set" still says that they pass.
const withoutHopesIn = (part: string): readonly string[] => {
  const kept: string[] = [];
  let hoping = false;
  let hoped = false;

  for (const each of part.split(/\band\b/)) {
    const from = hoping ? 0 : each.search(HOPED);

    if (from !== -1 && PASSED.test(each.slice(from))) {
      hoping = true;
      hoped = true;
    } else {
      hoping ||= HOPE_GOES_ON.test(each);
      kept.push(each);
    }
  }

  // In "the typecheck and the tests should pass" the hope is for both.
  return hoped ? kept.filter((each) => PASSED.test(each)) : kept;
};

/** The checks a hand-over note says pass. A clause that also speaks of failing or skipping claims nothing. */
export const claimedChecksIn = (note: string): readonly ClaimedCheck[] => {
  const claimed = new Set<ClaimedCheck>();

  for (const clause of note.toLowerCase().split(CLAUSES)) {
    const parts = clause.trim().split(PARTS);
    const stated = ASKS.test(clause.trim()) ? parts.slice(0, -1) : parts;
    const says = stated.flatMap(withoutHopesIn).join(', ');

    if (!PASSED.test(says) || DOUBTED.test(clause)) {
      continue;
    }

    for (const check of ['tests', 'typecheck'] as const) {
      if (CLAIMED[check].test(says)) {
        claimed.add(check);
      }
    }
  }

  return [...claimed];
};

// "Merged main into the branch" or "merged in the latest main" brings the base in; "merged into main" is the change.
const MERGED =
  /\bmerged\b(?!\s+(?:in\s+|with\s+|from\s+)?(?:the\s+|latest\s+|recent\s+)*(?:main|master|develop|trunk|base|origin|upstream)\b)/;

// A merge is of the change itself where the clause names a pull request, the task, or the work just added.
const OF_THE_CHANGE = /\b(?:task|change)\b|\band merged\b/;

const CLOSED = /\bclosed\b/;

const PULL_REQUEST_WORD = /\b(?:pr|pull request)s?\b|#\d+|\/pull\/\d+/;

// A clause about what is still to come, or about an issue, claims no state the pull request is in now.
const STATE_DOUBTED =
  /n't\b|\b(?:not|never|yet|once|until|when|if|unless|ready|awaiting|waiting|pending|should|will|could|would|to be|issues?)\b/;

// "Rebased after the dependency PR merged" or "the case where the PR is closed" names a merge as a time or a case.
const SUBORDINATING = /\b(?:after|before|since|where|whether)\b/;

const MERGED_OR_CLOSED = /\b(?:merged|closed)\b/;

const isSubordinate = (clause: string): boolean => {
  const from = clause.search(SUBORDINATING);

  return from !== -1 && MERGED_OR_CLOSED.test(clause.slice(from));
};

// Code and quotations are words the note shows, not what it says happened: "added a `merged` flag".
const QUOTED = /`[^`\n]*`|"[^"\n]*"|“[^”\n]*”/g;

// An opening quote with no end on its line opens nothing, so it is written as another one and its end is not looked for.
const endedQuotes = (line: string): string => {
  const end = line.lastIndexOf('”') + 1;

  return line.slice(0, end) + line.slice(end).replaceAll('“', '‘');
};

const withoutQuotes = (note: string): string =>
  note.split('\n').map(endedQuotes).join('\n').replace(QUOTED, ' ');

// `#699`, `acme/widgets#699`, or a link's `acme/widgets/pull/699`, with the repository where the note names it.
// An owner is read from its first letter only, or from right after another pull request's number.
const OWNER_START = String.raw`(?:\b(?=\w)(?<=(?<![\w.-])[.-]*)|(?=[.-])(?<=[#/]\d+))`;

const REPOSITORY_NAME = String.raw`${OWNER_START}([\w.-]+\/[\w.-]+)`;

const NAMED_PULL_REQUESTS = new RegExp(
  String.raw`(?:${REPOSITORY_NAME}\/pull\/|(?:${REPOSITORY_NAME})?#)(\d+)\b`,
  'g',
);

/** A pull request a note names: its number, and its repository where the note gives one. */
interface NamedPullRequest {
  readonly repository: string | null;
  readonly number: number;
}

const isNamed = (known: KnownPullRequest, named: NamedPullRequest): boolean =>
  known.url.number === named.number &&
  (named.repository === null ||
    sameRepositoryName(known.url.repository?.value ?? null, named.repository));

/** The number, with the repository where the task has another pull request of that number. */
const labelOf = (
  url: PullRequestUrl,
  known: readonly KnownPullRequest[],
): string => {
  if (url.number === null) {
    return url.value;
  }

  const alike = known.filter((each) => each.url.number === url.number);

  return `${alike.length > 1 ? (url.repository?.value ?? '') : ''}#${url.number}`;
};

const stateClaimsIn = (
  note: string,
): readonly { claim: ClaimedState; named: readonly NamedPullRequest[] }[] =>
  withoutQuotes(note.toLowerCase())
    .split(CLAUSES)
    .flatMap((clause) => {
      if (STATE_DOUBTED.test(clause) || isSubordinate(clause)) {
        return [];
      }

      const claim: ClaimedState | null =
        MERGED.test(clause) &&
        (PULL_REQUEST_WORD.test(clause) || OF_THE_CHANGE.test(clause))
          ? 'merged'
          : CLOSED.test(clause) && PULL_REQUEST_WORD.test(clause)
            ? 'closed'
            : null;
      const named = [...clause.matchAll(NAMED_PULL_REQUESTS)].map(
        (each): NamedPullRequest => ({
          repository: itemAt(each, 1) ?? itemAt(each, 2) ?? null,
          number: Number(itemAt(each, 3)),
        }),
      );

      return claim === null ? [] : [{ claim, named }];
    });

/**
 * The states a note claims the task's pull requests are in that Spotlight saw otherwise: merged while open or closed
 * unmerged, or closed while open. A claim naming no pull request is of all the task's; one naming any other is of
 * none of them.
 */
export const misstatedPullRequests = (
  note: string,
  known: readonly KnownPullRequest[],
): readonly UnbackedClaim[] => {
  const gaps = new Map<string, UnbackedClaim>();

  for (const { claim, named } of stateClaimsIn(note)) {
    // A clause that also names a pull request not the task's may say the state of that one: "builds on #650, merged".
    if (named.some((each) => !known.some((pr) => isNamed(pr, each)))) {
      continue;
    }

    const isSo = (each: KnownPullRequest): boolean =>
      claim === 'merged' ? each.merged : !each.open;
    // Pull requests of two repositories can have the same number, and then the claim may be of either.
    const meant =
      named.length === 0
        ? [known]
        : named.map((one) => known.filter((each) => isNamed(each, one)));

    for (const each of meant.filter((some) => !some.some(isSo)).flat()) {
      if (!gaps.has(each.url.value)) {
        gaps.set(each.url.value, {
          claim,
          why: 'pull-request-state',
          pullRequest: labelOf(each.url, known),
          seen: each.open ? 'open' : 'closed',
        });
      }
    }
  }

  return [...gaps.values()];
};

const COMPLETE = /\b(?:complete[ds]?|done|finished|ready)\b/;

const COMPLETION_DOUBTED =
  /n't\b|\?|\b(?:not|never|yet|once|until|when|if|unless|before|after|remaining|left|blocked|cannot|unable|needs?|should|will|would|could)\b/;

// A code block or a quoted line is words the run shows, not what it says: a quoted `spotlight handover --next done`.
const FENCED = /```[\s\S]*?(?:```|$)/g;

const BLOCK_QUOTED = /^[ \t]*>.*$/gm;

// Words that claim the work is complete, unless they end in a question: a run still asking claims nothing yet.
const saysComplete = (words: string | null): boolean => {
  const clauses = withoutQuotes(
    (words ?? '').toLowerCase().replace(FENCED, ' ').replace(BLOCK_QUOTED, ' '),
  )
    .split(CLAUSES)
    .map((clause) => clause.trim())
    .filter((clause) => clause !== '');

  return (
    !(itemAt(clauses, clauses.length - 1) ?? '').includes('?') &&
    clauses.some(
      (clause) => COMPLETE.test(clause) && !COMPLETION_DOUBTED.test(clause),
    )
  );
};

/**
 * A run that suggests closing its task, or ends without a hand-over while its last words say the work is complete,
 * at a station that opens pull requests while the task has none: the work never reached a pull request.
 */
export const unopenedClaim = (at: {
  readonly suggestsClosing: boolean;
  readonly lastWords: string | null;
  readonly opensPullRequests: boolean;
  readonly known: readonly KnownPullRequest[];
}): readonly UnbackedClaim[] =>
  (at.suggestsClosing || saysComplete(at.lastWords)) &&
  at.opensPullRequests &&
  at.known.length === 0
    ? [{ claim: 'complete', why: 'no-pull-request' }]
    : [];

// How a command stays whose end Spotlight did not see, as when its runner was lost.
const NO_END_SEEN = new Set(['pending', 'in_progress']);

type CheckGap = Extract<UnbackedClaim, { readonly claim: ClaimedCheck }>;

/** What a check shows that does not back its claim, whatever ran after it. */
const gapOf = (claim: ClaimedCheck, check: RanCheck): CheckGap | null => {
  const { step, command, hiddenBy, endsStep, printedStatus } = check;

  if (step.output !== null && failureShownIn(step.output)) {
    return { claim, why: 'failed', command };
  }
  if (printedStatus !== null) {
    return printedStatus === 0 ? null : { claim, why: 'failed', command };
  }
  if (step.status === 'failed' && endsStep) {
    return { claim, why: 'step-failed', command };
  }
  if (
    endsStep &&
    step.status !== null &&
    NO_END_SEEN.has(step.status) &&
    !(summaryReached(check) && passShownIn(claim, step.output ?? ''))
  ) {
    return { claim, why: 'end-unseen', command, failedBefore: null };
  }

  return hiddenBy === null || shownAnyway(claim, check)
    ? null
    : { claim, why: 'unseen', command, hiddenBy };
};

const unbackedOf = (
  claim: ClaimedCheck,
  steps: readonly RanStep[],
): CheckGap | null => {
  const checks = steps
    .filter(isCommand)
    .flatMap((step) => lastCheckIn(step, claim) ?? [])
    .reverse();
  const changedAfter = ({ step }: RanCheck): boolean =>
    steps.some((each) => each.index > step.index && isChange(each));
  const last = itemAt(checks, 0);

  if (!last) {
    return { claim, why: 'not-run' };
  }
  if (changedAfter(last)) {
    return { claim, why: 'changed-after', command: last.command };
  }

  const gap = gapOf(claim, last);

  if (gap?.why !== 'end-unseen') {
    return gap;
  }

  // A check without an end proves nothing new, so the one before it counts while the files are the same.
  const before = checks.find(
    (each) => gapOf(claim, each)?.why !== 'end-unseen',
  );

  if (!before || changedAfter(before)) {
    return gap;
  }

  const earlier = gapOf(claim, before);

  return earlier === null
    ? null
    : earlier.why === 'failed' || earlier.why === 'step-failed'
      ? { ...gap, failedBefore: before.command }
      : gap;
};

/**
 * The checks a note claims pass that the run's own commands do not show passing: it never ran one, changed files
 * after the last, the last failed, Spotlight did not see it end, or its status went into a pipe that hides a failure.
 */
export const unbackedClaims = (
  note: string,
  steps: readonly RanStep[],
): readonly UnbackedClaim[] =>
  claimedChecksIn(note).flatMap((claim) => unbackedOf(claim, steps) ?? []);

const SAYS: Readonly<Record<ClaimedCheck, string>> = {
  tests: 'It says the tests pass',
  typecheck: 'It says the typecheck passes',
};

const NAMED: Readonly<Record<ClaimedCheck, string>> = {
  tests: 'test command',
  typecheck: 'typecheck command',
};

type StateGap = Extract<
  UnbackedClaim,
  { why: 'pull-request-state' | 'no-pull-request' }
>;

const isStateGap = (gap: UnbackedClaim): gap is StateGap =>
  gap.why === 'pull-request-state' || gap.why === 'no-pull-request';

const reasonOf = (gap: CheckGap): string => {
  const named = NAMED[gap.claim];

  switch (gap.why) {
    case 'not-run':
      return `the run ran no ${named} Spotlight recognises`;
    case 'changed-after':
      return `the run changed files after its last ${named}, \`${gap.command}\``;
    case 'failed':
      return `the output of the step that last ran its ${named}, \`${gap.command}\`, shows failures`;
    case 'step-failed':
      return `its last ${named}, \`${gap.command}\`, failed`;
    case 'end-unseen':
      return `Spotlight did not see its last ${named}, \`${gap.command}\`, end${gap.failedBefore === null ? '' : `, and an earlier one, \`${gap.failedBefore}\`, did not pass`}`;
    case 'unseen':
      return gap.hiddenBy.by === 'pipe'
        ? `the run piped its last ${named}, \`${gap.command}\`, into \`${gap.hiddenBy.command}\`, which hides whether it failed`
        : `the run ran its last ${named}, \`${gap.command}\`, with \`${gap.hiddenBy.command}\`, which hides whether it failed`;
  }
};

const checksNotice = (gaps: readonly CheckGap[]): readonly string[] =>
  gaps.length === 0
    ? []
    : [
        [
          '**Spotlight could not confirm this note’s checks from the run’s commands.**',
          ...gaps.map(
            (each) => `- ${SAYS[each.claim]}, but ${reasonOf(each)}.`,
          ),
          'Run them again before relying on the note.',
        ].join('\n'),
      ];

const stateNotice = (gap: StateGap): string =>
  gap.why === 'no-pull-request'
    ? '**This note says the work is complete, but the task has no pull request.**'
    : `**This note says ${gap.pullRequest} is ${gap.claim}, but Spotlight sees it ${gap.seen === 'open' ? 'open' : 'closed unmerged'}.**`;

/** What the next station and people read under a hand-over note whose claims the run's commands or its pull requests do not back. */
export const unbackedNotice = (gaps: readonly UnbackedClaim[]): string | null =>
  gaps.length === 0
    ? null
    : [
        ...gaps.filter(isStateGap).map(stateNotice),
        ...checksNotice(
          gaps.filter((each): each is CheckGap => !isStateGap(each)),
        ),
      ].join('\n\n');
