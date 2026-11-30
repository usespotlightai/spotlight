import {
  DIGEST_LIMITS,
  LOOP_LENGTH,
  RunDigest,
  type ToolFailure,
  type ToolLoop,
  toolFailureKeyOf,
  toolLoopKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  inputKeyOf,
  shownInputOf,
} from '@maintenance/domain/services/call-input-keys';
import {
  callErrorOf,
  plainLinesOf,
} from '@maintenance/domain/services/error-kinds';
import {
  addedCosts,
  type AttemptTrail,
  type CallOutput,
  type RecordedTaskAttempt,
  type SpentCost,
  type TrailAttempt,
  type TrailCall,
  type TrailSpend,
  type TrailTiming,
} from '@maintenance/domain/value-objects/run-trail';
import type { SetupTime } from '@maintenance/domain/value-objects/setup-time';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const UNNAMED_TOOL = 'Unnamed tool';

const SHELL_KIND = 'execute';

const NO_OUTPUT = 'No output';

const COMMAND_WORDS = 3;

const CHANGE_FOLDER = 'cd';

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

const CUT = ' …';

const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, most - CUT.length)}${CUT}` : text;

const textOr = (text: string, fallback: string): string =>
  nonEmpty(text.trim()) ? text : fallback;

export const errorOf = (
  output: CallOutput | null,
): { readonly kind: string; readonly line: string } => {
  const error = callErrorOf(output);

  return error === null
    ? { kind: NO_OUTPUT, line: NO_OUTPUT }
    : {
        kind: cut(textOr(error.kind, NO_OUTPUT), DIGEST_LIMITS.errorKind),
        line: cut(error.line, DIGEST_LIMITS.errorLine),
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

const shownOf = (output: CallOutput): string =>
  output.omittedLines === 0
    ? output.head
    : `${output.head}\n${CUT_MARK}\n${output.tail}`;

const tailWithin = (text: string, most: number): string => {
  const lineStart = text.indexOf('\n', text.length - most - 1) + 1;

  return text
    .slice(
      lineStart > 0 && lineStart < text.length ? lineStart : text.length - most,
    )
    .trim();
};

const seenIn = (text: string, line: string): boolean =>
  plainLinesOf(text)
    .join('\n')
    .includes(line.endsWith(CUT) ? line.slice(0, -CUT.length) : line);

const outputOf = (output: CallOutput | null, line: string): string | null => {
  const text = output === null ? '' : shownOf(output).trim();

  if (!nonEmpty(text)) {
    return null;
  }

  const shown =
    text.length <= DIGEST_LIMITS.output
      ? text
      : `${CUT_MARK}\n${tailWithin(text, DIGEST_LIMITS.output - CUT_MARK.length - 1)}`;

  if (seenIn(shown, line)) {
    return shown;
  }

  const lead = `${line}\n${CUT_MARK}\n`;

  return `${lead}${tailWithin(text, DIGEST_LIMITS.output - lead.length)}`;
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

const costBetween = (
  spending: readonly TrailSpend[],
  from: Date,
  until: Date | null,
): SpentCost | null => {
  const timed = spending.filter((each) => isTime(each.at));
  const atEnd = latestBySession(
    until === null
      ? timed
      : timed.filter((each) => each.at.getTime() <= until.getTime()),
  );
  const before = latestBySession(
    timed.filter((each) => each.at.getTime() <= from.getTime()),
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
  const error = errorOf(call.output);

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
  output: outputOf(input.call.output, input.named.errorLine),
  stepsAfter: countOf(
    countOf(input.attempt.steps) - 1 - countOf(input.call.step),
  ),
  costAfter: costBetween(input.attempt.spending, input.startedAt, null),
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

interface TimedCall {
  readonly call: TrailCall;
  readonly tool: string;
  readonly inputKey: string | null;
  readonly startedAt: Date;
  readonly nextAt: Date | null;
}

interface FoundLoop {
  readonly first: TimedCall;
  readonly length: number;
  readonly until: Date;
}

const timeOf = (call: TrailCall, fallback: Date): Date =>
  isTime(call.startedAt) ? call.startedAt : fallback;

const timedCallOf = (
  call: TrailCall,
  next: TrailCall | undefined,
  fallback: Date,
): TimedCall => ({
  call,
  tool: toolOf(call),
  inputKey: inputKeyOf({
    input: call.input,
    inputCut: call.inputCut,
    shell: call.kind === SHELL_KIND,
  }),
  startedAt: timeOf(call, fallback),
  nextAt: next === undefined ? null : timeOf(next, fallback),
});

const callsByAgentOf = (
  attempt: TrailAttempt,
  fallback: Date,
): TimedCall[][] => {
  const byAgent = new Map<string | null, TrailCall[]>();

  for (const call of attempt.calls) {
    byAgent.set(call.subagentId, [
      ...(byAgent.get(call.subagentId) ?? []),
      call,
    ]);
  }

  return [...byAgent.values()].map((calls) =>
    calls.map((call, index) =>
      timedCallOf(call, itemAt(calls, index + 1), fallback),
    ),
  );
};

const repeats = (call: TimedCall, first: TimedCall): boolean =>
  call.inputKey !== null &&
  call.tool === first.tool &&
  call.inputKey === first.inputKey;

const foundLoopsOf = (calls: readonly TimedCall[]): FoundLoop[] => {
  const found: FoundLoop[] = [];
  let start = 0;

  for (let index = 1; index <= calls.length; index += 1) {
    const first = itemAt(calls, start);
    const last = itemAt(calls, index - 1);
    const next = itemAt(calls, index);

    if (
      first !== undefined &&
      last !== undefined &&
      (next === undefined || !repeats(next, first))
    ) {
      if (index - start >= LOOP_LENGTH) {
        found.push({
          first,
          length: index - start,
          until: last.nextAt ?? last.startedAt,
        });
      }

      start = index;
    }
  }

  return found;
};

const toolLoopOf = (
  loop: FoundLoop & { readonly first: { readonly inputKey: string } },
  attempt: TrailAttempt,
): ToolLoop => {
  const { first } = loop;

  return {
    tool: first.tool,
    command:
      first.call.kind === SHELL_KIND ? commandOf(first.call.input) : null,
    input: shownInputOf(first.call.input),
    inputKey: first.inputKey,
    occurrences: 1,
    longest: loop.length,
    calls: loop.length,
    at: first.startedAt,
    cost: costBetween(
      attempt.spending.filter(
        (each) => each.subagentId === first.call.subagentId,
      ),
      first.startedAt,
      loop.until,
    ),
  };
};

const isKeyed = (
  loop: FoundLoop,
): loop is FoundLoop & { readonly first: { readonly inputKey: string } } =>
  loop.first.inputKey !== null;

interface DigestedLoops {
  readonly loops: readonly ToolLoop[];
  readonly droppedLoopKinds: number;
}

const loopsOf = (attempt: TrailAttempt, fallback: Date): DigestedLoops => {
  const loops = new Map<string, ToolLoop>();
  const dropped = new Set<string>();
  const found = callsByAgentOf(attempt, fallback)
    .flatMap(foundLoopsOf)
    .filter(isKeyed)
    .sort((a, b) => a.first.startedAt.getTime() - b.first.startedAt.getTime());

  for (const each of found) {
    const loop = toolLoopOf(each, attempt);
    const key = toolLoopKeyOf(loop);
    const known = loops.get(key);

    if (known) {
      loops.set(key, {
        ...known,
        occurrences: known.occurrences + 1,
        longest: Math.max(known.longest, loop.longest),
        calls: known.calls + loop.calls,
        cost: addedCosts([known.cost, loop.cost]),
      });
    } else if (loops.size < DIGEST_LIMITS.loops) {
      loops.set(key, loop);
    } else {
      dropped.add(key);
    }
  }

  return { loops: [...loops.values()], droppedLoopKinds: dropped.size };
};

const setupStepsOf = (timing: TrailTiming): SetupTime['steps'] => {
  const longest = new Map<string, number>();

  for (const step of timing.setupSteps) {
    const name = cut(step.name.trim(), DIGEST_LIMITS.setupStep);
    const ms = Math.round(step.ms);

    if (nonEmpty(name) && Number.isSafeInteger(ms) && ms > 0) {
      longest.set(name, Math.max(longest.get(name) ?? 0, ms));
    }
  }

  return [...longest.entries()]
    .sort(([a, aMs], [b, bMs]) => bMs - aMs || a.localeCompare(b))
    .slice(0, DIGEST_LIMITS.setupSteps)
    .map(([name, ms]) => ({ name, ms }));
};

const setupOf = (timing: TrailTiming | null): SetupTime | null => {
  if (
    timing === null ||
    timing.readyAt === null ||
    timing.agentEndedAt === null
  ) {
    return null;
  }

  const started = timing.startedAt.getTime();
  const setupMs = timing.readyAt.getTime() - started;
  const wallMs = timing.agentEndedAt.getTime() - started;

  if (
    !Number.isSafeInteger(setupMs) ||
    !Number.isSafeInteger(wallMs) ||
    setupMs < 0 ||
    wallMs < 1 ||
    setupMs > wallMs
  ) {
    return null;
  }

  return { setupMs, wallMs, steps: setupStepsOf(timing) };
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
    loops: [],
    droppedLoopKinds: 0,
    setup: null,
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
      ? {
          failures: [],
          droppedKinds: 0,
          setup: null,
          loops: [],
          droppedLoopKinds: 0,
        }
      : {
          ...failuresOf(attempt.trail, attempt.recordedAt),
          setup: setupOf(attempt.trail.timing),
          ...loopsOf(attempt.trail, attempt.recordedAt),
        }),
    digestedAt: digesting.digestedAt,
  });
