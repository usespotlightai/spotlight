import {
  DIGEST_LIMITS,
  RunDigest,
  type ToolFailure,
  toolFailureKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import type {
  AttemptTrail,
  RecordedTaskAttempt,
  SpentCost,
  TrailAttempt,
  TrailCall,
  TrailSpend,
} from '@maintenance/domain/value-objects/run-trail';
import {
  type CallOutputTrail,
  FAILURE_LINE,
  isOmittedMark,
} from '@shared-kernel/domain/call-output';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const UNNAMED_TOOL = 'Unnamed tool';

const SHELL_KIND = 'execute';

const NO_OUTPUT = 'No output';

const COMMAND_WORDS = 3;

const CHANGE_FOLDER = 'cd';

const ESCAPE = String.fromCharCode(27);

const ANSI = new RegExp(`${ESCAPE}\\[[0-9;]*[A-Za-z]`, 'g');

const FENCE = /^`{3,}\w*$/;

const BANNERS: readonly ((line: string) => boolean)[] = [
  (line) => /^(?:process )?exit(?:ed with)? code:? -?\d+\.?$/i.test(line),
  (line) => /^> \S/.test(line),
  (line) => /^RUN\s+v\d/.test(line),
  isOmittedMark,
];

const EXCEPTION = /^(?:[A-Za-z_][\w.]*)?(?:Error|Exception)(?::|$)/;

const FAILED_TEST = /^(?:FAIL(?:ED)?\s+\S|● \S)/;

const PYTEST_REASON = /^(FAILED \S+) - .*$/;

const TEST_DURATION = /\s\d+(?:\.\d+)?\s?(?:ms|s)$/;

const TEST_COUNTS = /\s*\([^)]*\btests?\b[^)]*\)/g;

const COMMAND_FAILED = /^(?:Error: )?Command failed with exit code \d+/;

const NPM_CODE = /^npm (?:error|ERR!) code \S+$/;

const NPM_PREFIX = /^npm ERR!/;

const SUMMARY = /\b\d+ (?:failed|passed|skipped|errors?|warnings?|todo)\b/i;

const SUMMARY_LABEL = /^[^\d]*/;

const WRAPPER = /^npm (?:error|ERR!)\s/;

const isWrapper = (line: string): boolean =>
  WRAPPER.test(line) || COMMAND_FAILED.test(line);

const ISO_TIME =
  /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;

const UUID =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

const SHA = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi;

const QUOTED = /(^|[\s(:=,[])(["'`])[^"'`\n]*\2/g;

const PATH = /[\w.@~-]*\/[\w.@~/-]*/g;

const NUMBER = /\b\d+(?:\.\d+)*(?:ms|s|m|h|kb|mb|gb)?\b/gi;

const SEGMENTS = /&&|\|\||[;|]/;

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

const WORD = /^[a-z][a-z0-9:_-]*$/;

const PYTHON = /^python(?:\d+(?:\.\d+)?)?$/;

const VERSIONED = /^(@?[^@\s]+)@.*$/;

const VALUED_FLAGS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['timeout', new Set(['-s', '--signal', '-k', '--kill-after'])],
  ['env', new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string'])],
  ['nice', new Set(['-n', '--adjustment'])],
  [
    'xargs',
    new Set(['-I', '-i', '-n', '-P', '-L', '-l', '-d', '-s', '-E', '-a']),
  ],
  ['npx', new Set(['-p', '--package', '-c', '--call'])],
]);

const NO_FLAGS: ReadonlySet<string> = new Set();

const MICRO = 1_000_000;

const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, most - 2)} …` : text;

const textOr = (text: string, fallback: string): string =>
  nonEmpty(text.trim()) ? text : fallback;

const linesOf = (output: string): string[] =>
  output
    .replace(ANSI, '')
    .split('\n')
    .map((each) => each.replace(/\s+/g, ' ').trim())
    .filter((each) => each.length > 0 && !FENCE.test(each));

const isTestLine = (line: string): boolean => FAILED_TEST.test(line);

const isException = (line: string): boolean =>
  EXCEPTION.test(line) && !isWrapper(line);

const isGeneric = (line: string): boolean =>
  FAILURE_LINE.test(line) && !isWrapper(line) && !SUMMARY.test(line);

const isWrapperCode = (line: string): boolean =>
  NPM_CODE.test(line) || COMMAND_FAILED.test(line);

const RANKED: readonly ((line: string) => boolean)[] = [
  isTestLine,
  isException,
  isGeneric,
  isWrapperCode,
  (line) => SUMMARY.test(line),
];

const lastOf = (lines: readonly string[]): string | undefined =>
  itemAt(lines, lines.length - 1);

const withoutBanners = (lines: readonly string[]): string[] =>
  lines.filter((each) => !BANNERS.some((banner) => banner(each)));

const lineOf = (
  failures: readonly string[],
  lines: readonly string[],
): string | undefined => {
  const ranked = withoutBanners(failures.length > 0 ? failures : lines);
  const plain = withoutBanners(lines);

  for (const rank of RANKED) {
    const found = lastOf(ranked.filter(rank));

    if (found !== undefined) {
      return found;
    }
  }

  return firstOf(plain) ?? firstOf(lines);
};

const testKindOf = (line: string): string =>
  line
    .replace(PYTEST_REASON, '$1')
    .replace(TEST_COUNTS, '')
    .replace(TEST_DURATION, '')
    .replace(UUID, 'ID')
    .replace(NUMBER, 'N');

const summaryKindOf = (line: string): string => {
  const label = (SUMMARY_LABEL.exec(line)?.[0] ?? '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return `${label} failed`.trim();
};

const kindOf = (line: string): string => {
  if (isTestLine(line)) {
    return testKindOf(line);
  }

  return !isException(line) &&
    !isGeneric(line) &&
    !isWrapperCode(line) &&
    SUMMARY.test(line)
    ? summaryKindOf(line)
    : spelledKindOf(line.replace(NPM_PREFIX, 'npm error'));
};

const spelledKindOf = (line: string): string =>
  line
    .replace(ISO_TIME, 'TIME')
    .replace(UUID, 'ID')
    .replace(SHA, 'SHA')
    .replace(QUOTED, '$1"…"')
    .replace(PATH, '…')
    .replace(NUMBER, 'N');

export const errorOf = (
  output: CallOutputTrail | null,
): { readonly kind: string; readonly line: string } => {
  const line = lineOf(
    output === null ? [] : linesOf(output.failureLines.join('\n')),
    output === null ? [] : linesOf(output.output),
  );

  return line === undefined
    ? { kind: NO_OUTPUT, line: NO_OUTPUT }
    : {
        kind: cut(textOr(kindOf(line), NO_OUTPUT), DIGEST_LIMITS.errorKind),
        line: cut(line, DIGEST_LIMITS.errorLine),
      };
};

const commandIn = (input: string | null): string | null => {
  if (!nonEmpty(input)) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(input);

    return typeof parsed === 'object' &&
      parsed !== null &&
      'command' in parsed &&
      typeof parsed.command === 'string'
      ? parsed.command
      : null;
  } catch {
    return null;
  }
};

const withoutAssignments = (words: readonly string[]): string[] => {
  const first = words.findIndex((each) => !ASSIGNMENT.test(each));

  return first === -1 ? [] : words.slice(first);
};

const withoutFlags = (
  words: readonly string[],
  valued: ReadonlySet<string>,
): string[] => {
  let index = 0;

  while (itemAt(words, index)?.startsWith('-') === true) {
    index += valued.has(itemAt(words, index) ?? '') ? 2 : 1;
  }

  return words.slice(index);
};

const baseOf = (program: string): string =>
  program.split('/').filter(Boolean).pop() ?? program;

const unwrapped = (words: readonly string[]): string[] => {
  let rest = withoutAssignments(words);

  for (;;) {
    const first = firstOf(rest);

    if (first === undefined) {
      return [];
    }

    const program = baseOf(first);
    const valued = VALUED_FLAGS.get(program) ?? NO_FLAGS;

    if (program === 'timeout') {
      rest = withoutFlags(rest.slice(1), valued).slice(1);
    } else if (program === 'env') {
      rest = withoutAssignments(withoutFlags(rest.slice(1), valued));
    } else if (program === 'nice' || program === 'xargs') {
      rest = withoutFlags(rest.slice(1), valued);
    } else if (PYTHON.test(program) && itemAt(rest, 1) === '-m') {
      return rest.slice(2);
    } else if (program === 'npx') {
      const named = withoutFlags(rest.slice(1), valued);
      const pkg = firstOf(named);

      return pkg === undefined
        ? []
        : [pkg.replace(VERSIONED, '$1'), ...named.slice(1)];
    } else {
      return [program, ...rest.slice(1)];
    }
  }
};

export const commandOf = (input: string | null): string | null => {
  const command = commandIn(input);

  if (command === null) {
    return null;
  }

  const segments = command
    .split(SEGMENTS)
    .map((segment) => unwrapped(segment.trim().split(/\s+/).filter(Boolean)));
  const words = segments.find(
    (each) => each.length > 0 && firstOf(each) !== CHANGE_FOLDER,
  );
  const program = words && firstOf(words);

  if (!words || !nonEmpty(program)) {
    return null;
  }

  const after = words.slice(1);
  const plain = after.findIndex((each) => !WORD.test(each));
  const shown = [
    program,
    ...(plain === -1 ? after : after.slice(0, plain)),
  ].slice(0, COMMAND_WORDS);

  return cut(shown.join(' '), DIGEST_LIMITS.command);
};

const toolOf = (call: TrailCall): string => {
  const tool = call.tool.trim();
  const server = call.server?.trim() ?? '';

  if (!nonEmpty(tool)) {
    return UNNAMED_TOOL;
  }

  return cut(nonEmpty(server) ? `${server}/${tool}` : tool, DIGEST_LIMITS.tool);
};

const CUT_MARK = '…';

const outputOf = (output: string | null): string | null => {
  const text = output?.trim() ?? '';

  if (text.length <= DIGEST_LIMITS.output) {
    return nonEmpty(text) ? text : null;
  }

  const most = DIGEST_LIMITS.output - CUT_MARK.length - 1;
  const lineStart = text.indexOf('\n', text.length - most - 1) + 1;
  const tail = text.slice(
    lineStart > 0 && lineStart < text.length ? lineStart : text.length - most,
  );

  return `${CUT_MARK}\n${tail.trim()}`;
};

const isTime = (at: Date): boolean => !Number.isNaN(at.getTime());

const countOf = (value: number): number =>
  Number.isSafeInteger(value) && value > 0 ? value : 0;

const latestBySession = (
  spending: readonly TrailSpend[],
): Map<string, SpentCost | null> => {
  const latest = new Map<string, SpentCost | null>();

  for (const each of [...spending].sort(
    (a, b) => a.at.getTime() - b.at.getTime(),
  )) {
    latest.set(each.session, each.cost);
  }

  return latest;
};

const isKnownCost = (cost: SpentCost | null | undefined): cost is SpentCost =>
  cost !== null &&
  cost !== undefined &&
  Number.isFinite(cost.amount) &&
  cost.amount >= 0 &&
  nonEmpty(cost.currency.trim());

const costAfterOf = (
  spending: readonly TrailSpend[],
  at: Date,
): SpentCost | null => {
  const timed = spending.filter((each) => isTime(each.at));
  const atEnd = latestBySession(timed);
  const before = latestBySession(
    timed.filter((each) => each.at.getTime() <= at.getTime()),
  );
  const sessions = [...atEnd.keys()];
  const ends = sessions.map((each) => atEnd.get(each));
  const starts = sessions.map((each) => before.get(each));

  if (
    sessions.length === 0 ||
    !ends.every(isKnownCost) ||
    !starts.every(isKnownCost)
  ) {
    return null;
  }

  const currencies = new Set([...ends, ...starts].map((each) => each.currency));
  const currency = firstOf([...currencies]);
  const sum = (costs: readonly SpentCost[]): number =>
    costs.reduce((total, each) => total + each.amount, 0);
  const amount =
    Math.round(Math.max(0, sum(ends) - sum(starts)) * MICRO) / MICRO;

  return currencies.size !== 1 ||
    currency === undefined ||
    !Number.isFinite(amount)
    ? null
    : { amount, currency };
};

interface NamedFailure {
  readonly tool: string;
  readonly command: string | null;
  readonly errorKind: string;
  readonly errorLine: string;
}

const namedFailureOf = (call: TrailCall): NamedFailure => {
  const error = errorOf(
    call.output === null
      ? null
      : { output: call.output, failureLines: call.failureLines },
  );

  return {
    tool: toolOf(call),
    command: call.kind === SHELL_KIND ? commandOf(call.input) : null,
    errorKind: error.kind,
    errorLine: error.line,
  };
};

const failureOf = (input: {
  call: TrailCall;
  named: NamedFailure;
  attempt: TrailAttempt;
  startedAt: Date;
}): ToolFailure => ({
  ...input.named,
  calls: 1,
  at: input.startedAt,
  output: outputOf(input.call.output),
  stepsAfter: countOf(
    countOf(input.attempt.steps) - 1 - countOf(input.call.step),
  ),
  costAfter: costAfterOf(input.attempt.spending, input.startedAt),
});

interface DigestedFailures {
  readonly failures: readonly ToolFailure[];
  readonly droppedKinds: number;
}

const failuresOf = (
  attempt: TrailAttempt,
  fallback: Date,
): DigestedFailures => {
  const failures = new Map<string, ToolFailure>();
  const dropped = new Set<string>();
  const calls = attempt.calls
    .filter((each) => each.failed)
    .map((each) => ({
      call: each,
      startedAt: isTime(each.startedAt) ? each.startedAt : fallback,
    }))
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());

  for (const { call, startedAt } of calls) {
    const named = namedFailureOf(call);
    const key = toolFailureKeyOf(named);
    const known = failures.get(key);

    if (known) {
      failures.set(key, { ...known, calls: known.calls + 1 });
    } else if (failures.size < DIGEST_LIMITS.failures) {
      failures.set(key, failureOf({ call, named, attempt, startedAt }));
    } else {
      dropped.add(key);
    }
  }

  return { failures: [...failures.values()], droppedKinds: dropped.size };
};

export const undigestibleDigestOf = (
  attempt: RecordedTaskAttempt,
  digesting: { readonly digestedAt: Date; readonly shape: number },
): RunDigest =>
  RunDigest.of({
    runId: attempt.runId,
    attempt: attempt.attempt,
    workspaceId: attempt.workspaceId,
    teamId: attempt.teamId,
    taskId: attempt.taskId,
    recordedAt: attempt.recordedAt,
    state: 'undigestible',
    shape: digesting.shape,
    failures: [],
    droppedKinds: 0,
    digestedAt: digesting.digestedAt,
  });

export const runDigestOf = (
  attempt: AttemptTrail,
  digesting: { readonly digestedAt: Date; readonly shape: number },
): RunDigest =>
  RunDigest.of({
    runId: attempt.runId,
    attempt: attempt.attempt,
    workspaceId: attempt.workspaceId,
    teamId: attempt.teamId,
    taskId: attempt.taskId,
    recordedAt: attempt.recordedAt,
    state: attempt.trail === null ? 'unreadable' : 'digested',
    shape: digesting.shape,
    ...(attempt.trail === null
      ? { failures: [], droppedKinds: 0 }
      : failuresOf(attempt.trail, attempt.recordedAt)),
    digestedAt: digesting.digestedAt,
  });
