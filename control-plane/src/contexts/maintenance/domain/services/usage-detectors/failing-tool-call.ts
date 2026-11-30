import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  type RunDigest,
  toolFailureKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { moneyOf } from '@maintenance/domain/services/usage-detectors/money';
import type {
  FailedToolCall,
  ReadRun,
  ToolCallsRead,
} from '@maintenance/domain/value-objects/failed-tool-call';
import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';
import {
  settlesAt,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_NAMED_TASKS,
  type NamedTask,
  type UsageExample,
  type UsageFact,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageStation } from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import { firstOf } from '@shared-kernel/domain/item-at';

const DAY_MS = 24 * 60 * 60 * 1000;

export type ToolCallFindings =
  | { readonly kind: 'measured'; readonly findings: readonly UsageFinding[] }
  | { readonly kind: 'unmeasured' }
  | { readonly kind: 'unread'; readonly counts: ReadCounts };

const DETECTOR = 'failing-tool-call';

const RULE = USAGE_DETECTOR_RULES[DETECTOR];

const FAILING_WITHIN_MS = 14 * DAY_MS;

export const RUN_DIGEST_RETENTION_MS = 30 * DAY_MS;

export const keepsDigestsFor = (retentionMs: number): boolean =>
  retentionMs >= FAILING_WITHIN_MS && retentionMs >= RULE.settle.withinMs;

export const FAILING_TOOL_CALL_DIGEST_SHAPE = 5;

export const TOOL_CALLS_READ = {
  runs: 2_000,
  shape: FAILING_TOOL_CALL_DIGEST_SHAPE,
};

const QUOTED_EXAMPLES = 2;

const MAX_SHOWN_ERROR = 60;

const MAX_TASK_NAME = 80;

const DAYS = Math.round(FAILING_WITHIN_MS / DAY_MS);

const SETTLE_DAYS = Math.round(RULE.settle.withinMs / DAY_MS);

const DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, most - 2)} …` : text;

interface WindowRun {
  readonly runId: FailedToolCall['runId'];
  readonly taskId: FailedToolCall['taskId'];
  readonly beganAt: Date;
}

const addedCosts = (costs: readonly (SpentCost | null)[]): SpentCost | null => {
  const currencies = new Set(costs.map((each) => each?.currency ?? null));
  const currency = firstOf([...currencies]);

  return currencies.size !== 1 || currency === null || currency === undefined
    ? null
    : {
        amount: costs.reduce((sum, each) => sum + (each?.amount ?? 0), 0),
        currency,
      };
};

export const runFailuresOf = (
  run: WindowRun,
  digests: readonly RunDigest[],
): FailedToolCall[] => {
  const byKind = new Map<string, FailedToolCall>();

  for (const digest of [...digests].sort((a, b) => a.attempt - b.attempt)) {
    for (const failure of digest.failures) {
      const key = toolFailureKeyOf(failure);
      const known = byKind.get(key);

      byKind.set(
        key,
        known
          ? {
              ...known,
              errorLine: failure.errorLine,
              output: failure.output,
              calls: known.calls + failure.calls,
              stepsAfter: known.stepsAfter + failure.stepsAfter,
              costAfter: addedCosts([known.costAfter, failure.costAfter]),
            }
          : {
              runId: run.runId,
              taskId: run.taskId,
              beganAt: run.beganAt,
              failedAt: failure.at,
              tool: failure.tool,
              command: failure.command,
              errorKind: failure.errorKind,
              errorLine: failure.errorLine,
              calls: failure.calls,
              output: failure.output,
              stepsAfter: failure.stepsAfter,
              costAfter: failure.costAfter,
            },
      );
    }
  }

  return [...byKind.values()];
};

const subjectOf = (failure: FailedToolCall): string =>
  toolFailureKeyOf(failure);

const calledOf = (failure: FailedToolCall): string =>
  failure.command ?? failure.tool;

const inStartOrder = (failures: readonly FailedToolCall[]): FailedToolCall[] =>
  [...failures].sort(
    (a, b) =>
      a.beganAt.getTime() - b.beganAt.getTime() ||
      a.runId.value.localeCompare(b.runId.value),
  );

const tasksOf = (failures: readonly FailedToolCall[]): string[] => [
  ...new Set(failures.map((each) => each.taskId.value)),
];

const latestTasksOf = (
  failures: readonly FailedToolCall[],
): FailedToolCall[] => {
  const seen = new Set<string>();

  return [...failures].reverse().filter((each) => {
    if (seen.has(each.taskId.value)) {
      return false;
    }

    seen.add(each.taskId.value);
    return true;
  });
};

const medianOf = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
};

const costFactOf = (failures: readonly FailedToolCall[]): UsageFact[] => {
  const known = failures.flatMap((each) =>
    each.costAfter ? [each.costAfter] : [],
  );
  const currencies = new Set(known.map((each) => each.currency));
  const currency = firstOf([...currencies]);

  if (currencies.size !== 1 || currency === undefined) {
    return [];
  }

  const total = known.reduce((sum, each) => sum + each.amount, 0);

  return [
    {
      label: 'Cost after the first failure',
      value: `${moneyOf(total, currency)} over ${known.length} runs`,
    },
  ];
};

const noteOf = (failure: FailedToolCall): string => {
  const cost = failure.costAfter
    ? ` and ${moneyOf(failure.costAfter.amount, failure.costAfter.currency)}`
    : '';

  return `Failed on ${DAY_FORMAT.format(failure.failedAt)}, then ${failure.stepsAfter} more steps${cost}`;
};

const examplesOf = (failures: readonly FailedToolCall[]): UsageExample[] =>
  latestTasksOf(failures)
    .slice(0, QUOTED_EXAMPLES)
    .map((each) => ({
      runId: each.runId,
      taskId: each.taskId,
      beganAt: each.beganAt,
      note: noteOf(each),
      output: each.output,
    }));

const namedTasksOf = (
  failures: readonly FailedToolCall[],
  names: ReadonlyMap<string, string>,
): NamedTask[] =>
  latestTasksOf(failures)
    .slice(0, MAX_NAMED_TASKS)
    .flatMap((each) => {
      const name = names.get(each.taskId.value);

      return name === undefined || name.trim().length === 0
        ? []
        : [{ taskId: each.taskId, name: cut(name.trim(), MAX_TASK_NAME) }];
    });

interface ReadCounts {
  readonly attempts: number;
  readonly unread: number;
}

const unreadFactOf = (counts: ReadCounts): UsageFact[] =>
  counts.unread === 0
    ? []
    : [
        {
          label: 'Attempts not read',
          value: `${counts.unread} of ${counts.attempts} run attempts could not be read, counted as not failing`,
        },
      ];

const findingOf = (input: {
  station: UsageStation;
  failures: readonly FailedToolCall[];
  names: ReadonlyMap<string, string>;
  afterFix: boolean;
  counts: ReadCounts;
}): UsageFinding => {
  const { station, failures, afterFix } = input;
  const [first] = failures;
  const last = failures[failures.length - 1];
  const shownError = cut(last.errorLine, MAX_SHOWN_ERROR);
  const tasks = tasksOf(failures).length;
  const called = calledOf(first);
  const which = afterFix ? 'since the fix' : `in ${DAYS} days`;
  const calls = failures.reduce((sum, each) => sum + each.calls, 0);

  return UsageFinding.found({
    detector: DETECTOR,
    stationId: station.id,
    subject: subjectOf(first),
    summary: `${station.name} runs fail ${called} on ${tasks} tasks ${which}: ${shownError}`,
    proposal: `Fix what makes ${called} fail in the runs: the tool config, a setup step, or how the repository says to use it`,
    measure: {
      value: tasks,
      threshold: RULE.evidence.tasks,
      unit: 'tasks',
      currency: null,
    },
    runs: failures.length,
    tasks,
    from: first.beganAt,
    to: last.beganAt,
    agentFingerprint: null,
    facts: [
      { label: 'Tool', value: first.tool },
      ...(first.command === null
        ? []
        : [{ label: 'Command', value: first.command }]),
      { label: 'Error', value: shownError },
      {
        label: 'Failed calls',
        value: `${calls} in ${failures.length} runs on ${tasks} tasks ${which}`,
      },
      {
        label: 'Steps after the first failure',
        value: `${medianOf(failures.map((each) => each.stepsAfter))} per run, median`,
      },
      ...costFactOf(failures),
      ...unreadFactOf(input.counts),
    ],
    examples: examplesOf(failures),
    namedTasks: namedTasksOf(failures, input.names),
  });
};

const meetsEvidence = (failures: readonly FailedToolCall[]): boolean =>
  failures.length >= RULE.evidence.runs &&
  tasksOf(failures).length >= RULE.evidence.tasks;

const bySubject = (
  failures: readonly FailedToolCall[],
): Map<string, FailedToolCall[]> => {
  const groups = new Map<string, FailedToolCall[]>();

  for (const each of failures) {
    const subject = subjectOf(each);
    groups.set(subject, [...(groups.get(subject) ?? []), each]);
  }

  return groups;
};

interface JudgedWindow {
  readonly includes: (beganAt: Date) => boolean;
}

const detectionWindowOf = (now: Date): JudgedWindow => ({
  includes: (beganAt) =>
    beganAt.getTime() >= now.getTime() - FAILING_WITHIN_MS &&
    beganAt.getTime() <= now.getTime(),
});

const afterFixWindowOf = (fixingSince: Date): JudgedWindow => {
  const bound = settlesAt(RULE.settle, fixingSince).getTime();

  return {
    includes: (beganAt) =>
      beganAt.getTime() > fixingSince.getTime() && beganAt.getTime() <= bound,
  };
};

const countsIn = (runs: readonly ReadRun[], window: JudgedWindow): ReadCounts =>
  runs
    .filter((each) => window.includes(each.beganAt))
    .reduce(
      (counts, each) => ({
        attempts: counts.attempts + each.attempts,
        unread: counts.unread + each.unread,
      }),
      { attempts: 0, unread: 0 },
    );

const isMostlyUnread = (counts: ReadCounts): boolean =>
  counts.unread > counts.attempts * RULE.evidence.mostUnread;

const recentOf = (
  failures: readonly FailedToolCall[],
  now: Date,
): FailedToolCall[] => {
  const window = detectionWindowOf(now);

  return failures.filter((each) => window.includes(each.beganAt));
};

const foundGroups = (
  failures: readonly FailedToolCall[],
  now: Date,
): FailedToolCall[][] =>
  [...bySubject(recentOf(failures, now)).entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, group]) => inStartOrder(group))
    .filter(meetsEvidence);

interface SettleInput {
  readonly subject: string | null;
  readonly fixingSince: Date;
}

const afterFixOf = (
  failures: readonly FailedToolCall[],
  settle: SettleInput,
): FailedToolCall[] => {
  const window = afterFixWindowOf(settle.fixingSince);

  return inStartOrder(
    failures.filter(
      (each) =>
        subjectOf(each) === settle.subject && window.includes(each.beganAt),
    ),
  );
};

export const toolCallsReadSince = (
  now: Date,
  fixingSince: readonly Date[],
): Date =>
  new Date(
    Math.min(
      now.getTime() - FAILING_WITHIN_MS,
      ...fixingSince.map((each) => each.getTime()),
    ),
  );

export const toolCallTasksToName = (input: {
  read: ToolCallsRead;
  now: Date;
  settling: readonly SettleInput[];
}): string[] => {
  const { read } = input;

  if (read.kind !== 'read') {
    return [];
  }

  const { failures } = read;
  const groups = [
    ...(isMostlyUnread(countsIn(read.runs, detectionWindowOf(input.now)))
      ? []
      : foundGroups(failures, input.now)),
    ...input.settling
      .filter(
        (each) =>
          !isMostlyUnread(
            countsIn(read.runs, afterFixWindowOf(each.fixingSince)),
          ),
      )
      .map((each) => afterFixOf(failures, each))
      .filter(meetsEvidence),
  ];

  return [
    ...new Set(
      groups.flatMap((group) =>
        latestTasksOf(group)
          .slice(0, MAX_NAMED_TASKS)
          .map((each) => each.taskId.value),
      ),
    ),
  ];
};

export const failingToolCallFindings = (input: {
  station: UsageStation;
  read: ToolCallsRead;
  names: ReadonlyMap<string, string>;
  now: Date;
}): ToolCallFindings => {
  const { read } = input;

  if (read.kind !== 'read') {
    return { kind: 'unmeasured' };
  }

  const counts = countsIn(read.runs, detectionWindowOf(input.now));

  return isMostlyUnread(counts)
    ? { kind: 'unread', counts }
    : {
        kind: 'measured',
        findings: foundGroups(read.failures, input.now).map((failures) =>
          findingOf({
            station: input.station,
            failures,
            names: input.names,
            afterFix: false,
            counts,
          }),
        ),
      };
};

export const failingToolCallSettling = (input: {
  station: UsageStation;
  read: ToolCallsRead;
  names: ReadonlyMap<string, string>;
  finding: UsageFinding;
  progress: UsageSettlingProgress;
  fixingSince: Date;
  now: Date;
}): UsageSettling => {
  const over =
    input.now.getTime() >= settlesAt(RULE.settle, input.fixingSince).getTime();
  const { read } = input;
  const unjudged: UsageSettling = over
    ? { kind: 'incomparable' }
    : { kind: 'waiting', progress: input.progress };

  if (read.kind !== 'read') {
    return unjudged;
  }

  const counts = countsIn(read.runs, afterFixWindowOf(input.fixingSince));

  if (isMostlyUnread(counts)) {
    return unjudged;
  }

  const counted = afterFixOf(read.failures, {
    subject: input.finding.subject,
    fixingSince: input.fixingSince,
  });

  if (meetsEvidence(counted)) {
    return {
      kind: 'over',
      finding: findingOf({
        station: input.station,
        failures: counted,
        names: input.names,
        afterFix: true,
        counts,
      }),
    };
  }

  if (over) {
    return { kind: 'under' };
  }

  return {
    kind: 'waiting',
    progress: {
      runs: counted.length,
      tasks: tasksOf(counted).length,
      waitingFor: 'window-end',
    },
  };
};

export const FAILING_TOOL_CALL_TASK = {
  title: 'Stop a tool call failing in the runs',
  change: [
    'Make this tool call work for the agents, in this order of preference:',
    '1. Fix the cause in the tool or its setup: a missing install, a setup step the runs need, a wrong path or a broken default in the tool config.',
    '2. Document how to use the tool in the repository’s own agent instructions, AGENTS.md or a skill, when the call fails because the agents call it the wrong way.',
  ],
  doneWhen: [
    'The call works on your change, and you say in your hand-over what made it fail.',
    `After the fix is merged, Spotlight watches this call for ${SETTLE_DAYS} days. The pattern settles when the call fails this way on fewer than ${RULE.evidence.tasks} tasks in that time, and opens again when it fails on ${RULE.evidence.tasks} or more.`,
  ],
} as const;
