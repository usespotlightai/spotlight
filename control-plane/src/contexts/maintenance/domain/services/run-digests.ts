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
import { earlyReadsOf } from '@maintenance/domain/services/early-reads';
import {
  callErrorOf,
  plainLinesOf,
} from '@maintenance/domain/services/error-kinds';
import { commandOf } from '@maintenance/domain/services/shell-commands';
import {
  CUT,
  costBetween,
  cut,
  isTime,
  SHELL_KIND,
  toolOf,
} from '@maintenance/domain/services/trail-calls';
import { wastedLookupsOf } from '@maintenance/domain/services/wasted-lookups';
import { DIGEST_PART_SHAPES } from '@maintenance/domain/value-objects/digest-shape';
import {
  addedCosts,
  type AttemptTrail,
  type CallOutput,
  type RecordedTaskAttempt,
  type TrailAttempt,
  type TrailCall,
  type TrailTiming,
} from '@maintenance/domain/value-objects/run-trail';
import type { SetupTime } from '@maintenance/domain/value-objects/setup-time';
import { endOf } from '@shared-kernel/domain/end-of';
import { itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const NO_OUTPUT = 'No output';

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

const CUT_MARK = '…';

const shownOf = (output: CallOutput): string =>
  output.omittedLines === 0
    ? output.head
    : `${output.head}\n${CUT_MARK}\n${output.tail}`;

const tailWithin = (text: string, most: number): string => {
  const lineStart = text.indexOf('\n', text.length - most - 1) + 1;

  return (
    lineStart > 0 && lineStart < text.length
      ? text.slice(lineStart)
      : endOf(text, most)
  ).trim();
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

const countOf = (value: number): number =>
  Number.isSafeInteger(value) && value > 0 ? value : 0;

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
    earlyReads: null,
    wastedLookups: null,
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
          earlyReads: null,
          wastedLookups: null,
        }
      : {
          ...failuresOf(attempt.trail, attempt.recordedAt),
          setup: setupOf(attempt.trail.timing),
          ...loopsOf(attempt.trail, attempt.recordedAt),
          earlyReads:
            digesting.shape >= DIGEST_PART_SHAPES.earlyReads
              ? earlyReadsOf(attempt.trail)
              : null,
          wastedLookups:
            digesting.shape >= DIGEST_PART_SHAPES.wastedLookups
              ? wastedLookupsOf(attempt.trail)
              : null,
        }),
    digestedAt: digesting.digestedAt,
  });
