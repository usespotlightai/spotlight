import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { RunDigest } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { digestedRunsOf } from '@maintenance/domain/services/digested-runs';
import {
  counted,
  plural,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import type { RecordedRunsRead } from '@maintenance/domain/value-objects/digest-read';
import {
  type FindingProse,
  type ProsePart,
  station as stationPart,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import type {
  SetupRun,
  SetupStepTime,
  SetupTime,
  SetupTimesRead,
} from '@maintenance/domain/value-objects/setup-time';
import {
  DAY_MS,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_FINDING_EXAMPLES,
  type UsageFact,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageStation } from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import { firstOf } from '@shared-kernel/domain/item-at';

const DETECTOR = 'slow-setup';

const RULE = USAGE_DETECTOR_RULES[DETECTOR];

const SLOW_SETUP_RECENT_RUNS = 20;

const SLOW_SETUP_RECENT_WITHIN_MS = 14 * DAY_MS;

const SLOW_SETUP_SHARE_PERCENT = 50;

export const SLOW_SETUP_SETTLE_WITHIN_MS = 28 * DAY_MS;

const SHOWN_STEPS = 3;

const PERCENT = 100;

const SETTLE_DAYS = Math.round(SLOW_SETUP_SETTLE_WITHIN_MS / DAY_MS);

export const SLOW_SETUP_TASK = {
  title: 'Make setup faster',
  quotes:
    'Each run below is one of the slowest example runs, with how long its setup took.',
  change: [
    'Make the slowest setup steps above faster, in this order of preference:',
    '1. Remove work that the runs do not need: a smaller checkout, fewer repositories, or no install of what the station never uses.',
    '2. Keep what setup makes from one run to the next: a cached dependency install, a warm image, or a prebuilt artifact.',
    '3. Make the step itself faster: run independent steps at the same time, or use a faster install command.',
  ],
  doneWhen: [
    'The slowest steps take less time on your change, and you say in your hand-over what made them slow and how long they take now.',
    `After the fix is merged, Spotlight reads the runs after the merge until it has ${RULE.settle.runs} or more on ${RULE.evidence.tasks} or more tasks, for up to ${SETTLE_DAYS} days. The pattern settles when those runs spend less than ${SLOW_SETUP_SHARE_PERCENT}% of their time in setup, median, and opens again when they spend ${SLOW_SETUP_SHARE_PERCENT}% or more.`,
  ],
} as const;

export const keepsSetupTimesFor = (retentionMs: number): boolean =>
  retentionMs >= SLOW_SETUP_RECENT_WITHIN_MS &&
  retentionMs >= SLOW_SETUP_SETTLE_WITHIN_MS;

interface MeasuredRun extends SetupRun {
  readonly setup: SetupTime;
}

export const runSetupOf = (digests: readonly RunDigest[]): SetupTime | null => {
  const timed = digests.flatMap((each) => (each.setup ? [each.setup] : []));

  if (timed.length === 0) {
    return null;
  }

  const longest = new Map<string, number>();

  for (const step of timed.flatMap((each) => each.steps)) {
    longest.set(step.name, Math.max(longest.get(step.name) ?? 0, step.ms));
  }

  return {
    setupMs: timed.reduce((sum, each) => sum + each.setupMs, 0),
    wallMs: timed.reduce((sum, each) => sum + each.wallMs, 0),
    steps: [...longest.entries()].map(([name, ms]) => ({ name, ms })),
  };
};

const measured = (runs: readonly SetupRun[]): MeasuredRun[] =>
  runs.flatMap((each) => (each.setup ? [{ ...each, setup: each.setup }] : []));

const inStartOrder = <Run extends SetupRun>(runs: readonly Run[]): Run[] =>
  [...runs].sort(
    (a, b) =>
      a.beganAt.getTime() - b.beganAt.getTime() ||
      a.runId.value.localeCompare(b.runId.value),
  );

const tasksOf = (runs: readonly SetupRun[]): number =>
  new Set(runs.map((each) => each.taskId.value)).size;

const medianOf = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

const shareOf = (setup: SetupTime): number =>
  (setup.setupMs / setup.wallMs) * PERCENT;

const medianShareOf = (runs: readonly MeasuredRun[]): number =>
  medianOf(runs.map((each) => shareOf(each.setup)));

export const durationOf = (ms: number): string => {
  const seconds = Math.round(ms / 1000);

  if (seconds < 60) {
    return `${seconds}s`;
  }

  const minutes = Math.floor(seconds / 60);

  if (minutes < 60) {
    return seconds % 60 === 0 ? `${minutes}m` : `${minutes}m ${seconds % 60}s`;
  }

  const hours = Math.floor(minutes / 60);

  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
};

const slowestStepsOf = (runs: readonly MeasuredRun[]): SetupStepTime[] => {
  const byName = new Map<string, number[]>();

  for (const step of runs.flatMap((each) => each.setup.steps)) {
    byName.set(step.name, [...(byName.get(step.name) ?? []), step.ms]);
  }

  return [...byName.entries()]
    .map(([name, times]) => ({ name, ms: medianOf(times) }))
    .sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name))
    .slice(0, SHOWN_STEPS);
};

const stepsFactOf = (runs: readonly MeasuredRun[]): UsageFact => {
  const steps = slowestStepsOf(runs);

  return {
    label: 'Slowest setup steps',
    value:
      steps.length === 0
        ? 'Not recorded'
        : steps.map((each) => `${each.name} ${durationOf(each.ms)}`).join(', '),
  };
};

const unmeasuredFactOf = (input: {
  readonly measured: number;
  readonly read: number;
}): UsageFact[] =>
  input.read === input.measured
    ? []
    : [
        {
          label: 'Runs not timed',
          value: `${input.read - input.measured} of ${input.read} runs never reached the agent or could not be read, left out`,
        },
      ];

const causeOf = (runs: readonly MeasuredRun[]): ProsePart[] | null => {
  const steps = slowestStepsOf(runs);
  const slowest = firstOf(steps);
  const others = steps.slice(1);

  if (slowest === undefined) {
    return null;
  }

  return [
    text('The slowest setup step is '),
    value(slowest.name),
    text(' at '),
    value(durationOf(slowest.ms)),
    ...others.flatMap((each, index) => [
      text(index === 0 ? ', then ' : ' and '),
      value(each.name),
      text(' at '),
      value(durationOf(each.ms)),
    ]),
    text('.'),
  ];
};

const proseOf = (input: {
  station: UsageStation;
  runs: readonly MeasuredRun[];
  read: number;
  threshold: number;
  share: number;
  setup: string;
  wall: string;
  over: number;
  which: string;
}): FindingProse => {
  const { runs, threshold, share } = input;
  const left = input.read - runs.length;
  const slowest = firstOf(slowestStepsOf(runs));
  const cause = causeOf(runs);

  return {
    headline: `${input.station.name} runs spend ${share > threshold ? 'more than' : 'at least'} ${threshold}% of their time in setup`,
    paragraphs: [
      [
        text('Setup takes '),
        value(input.setup),
        text(' of a '),
        value(input.wall),
        text(' run at '),
        stationPart(input.station),
        text(`, median over ${input.which}. The limit is `),
        value(`${threshold}%`),
        text(' of the run, and '),
        value(input.over),
        text(
          ` of ${counted(runs.length, 'run', 'runs')} ${plural(input.over, 'reaches', 'reach')} it.`,
        ),
        ...(left > 0
          ? [
              text(' '),
              value(left),
              text(
                ` more ${plural(left, 'run', 'runs')} never reached the agent or could not be read, so the median leaves ${plural(left, 'it', 'them')} out.`,
              ),
            ]
          : []),
      ],
      ...(cause ? [cause] : []),
    ],
    share: { part: 'Setup', rest: 'Rest of the run', percent: share },
    proposal: [
      text('Make '),
      ...(slowest
        ? [text('the '), value(slowest.name), text(' step')]
        : [text('setup')]),
      text(
        ' faster with a warm image, a cached install or a smaller checkout.',
      ),
    ],
    examplesLead: 'Slowest runs',
  };
};

const findingOf = (input: {
  station: UsageStation;
  runs: readonly MeasuredRun[];
  read: number;
  threshold: number;
  afterFix: boolean;
}): UsageFinding => {
  const { station, runs, threshold } = input;
  const share = Math.round(medianShareOf(runs));
  const setup = durationOf(medianOf(runs.map((each) => each.setup.setupMs)));
  const wall = durationOf(medianOf(runs.map((each) => each.setup.wallMs)));
  const over = runs.filter((each) => shareOf(each.setup) >= threshold).length;
  const which = input.afterFix
    ? `the ${counted(runs.length, 'run', 'runs')} after the fix`
    : `the last ${counted(runs.length, 'run', 'runs')}`;
  const slowest = [...runs]
    .sort(
      (a, b) =>
        b.setup.setupMs - a.setup.setupMs ||
        a.runId.value.localeCompare(b.runId.value),
    )
    .slice(0, MAX_FINDING_EXAMPLES);
  const first = runs[0];
  const last = runs[runs.length - 1];

  return UsageFinding.found({
    detector: DETECTOR,
    stationId: station.id,
    subject: null,
    summary: `${station.name} runs spend ${share}% of their time in setup, ${setup} per run over ${which}`,
    proposal:
      'Make setup faster with a warm image, a cached install or a smaller checkout',
    measure: {
      value: share,
      threshold,
      unit: '% of wall time in setup',
      currency: null,
    },
    runs: runs.length,
    tasks: tasksOf(runs),
    from: first.beganAt,
    to: last.beganAt,
    agentFingerprint: null,
    facts: [
      { label: 'Setup time', value: `${setup} per run, median` },
      {
        label: 'Share of wall time',
        value: `${share}% per run, median over ${which}`,
      },
      { label: 'Wall time', value: `${wall} per run, median` },
      stepsFactOf(runs),
      {
        label: 'Runs mostly in setup',
        value: `${over} of ${runs.length} spent ${threshold}% or more of their time in setup`,
      },
      ...unmeasuredFactOf({ measured: runs.length, read: input.read }),
    ],
    prose: proseOf({
      station,
      runs,
      read: input.read,
      threshold,
      share,
      setup,
      wall,
      over,
      which,
    }),
    examples: slowest.map((each) => ({
      runId: each.runId,
      taskId: each.taskId,
      beganAt: each.beganAt,
      note: `Setup took ${durationOf(each.setup.setupMs)} of ${durationOf(each.setup.wallMs)}, ${Math.round(shareOf(each.setup))}%`,
      output: null,
      steps: [],
    })),
    namedTasks: [],
  });
};

const meetsEvidence = (runs: readonly SetupRun[]): boolean =>
  runs.length >= RULE.evidence.runs && tasksOf(runs) >= RULE.evidence.tasks;

export const setupTimesReadOf = (
  recorded: RecordedRunsRead,
  since: Date,
): SetupTimesRead => {
  const read = digestedRunsOf(recorded, { since, shape: RULE.digestShape });

  if (read.kind !== 'read') {
    return read;
  }

  return {
    kind: 'read',
    runs: read.runs.map(({ run, digests }) => ({
      runId: run.runId,
      taskId: run.taskId,
      beganAt: run.beganAt,
      setup: runSetupOf(digests),
    })),
  };
};

export const setupTimesReadSince = (
  now: Date,
  fixingSince: readonly Date[],
): Date =>
  new Date(
    Math.min(
      now.getTime() - SLOW_SETUP_RECENT_WITHIN_MS,
      ...fixingSince.map((each) => each.getTime()),
    ),
  );

export type SetupFindings =
  | { readonly kind: 'measured'; readonly findings: readonly UsageFinding[] }
  | { readonly kind: 'unmeasured' };

export const slowSetupFindings = (input: {
  station: UsageStation;
  read: SetupTimesRead;
  now: Date;
}): SetupFindings => {
  const { read } = input;

  if (read.kind !== 'read') {
    return { kind: 'unmeasured' };
  }

  const since = input.now.getTime() - SLOW_SETUP_RECENT_WITHIN_MS;
  const inWindow = inStartOrder(
    read.runs.filter(
      (each) =>
        each.beganAt.getTime() >= since &&
        each.beganAt.getTime() <= input.now.getTime(),
    ),
  );
  const recent = measured(inWindow).slice(-SLOW_SETUP_RECENT_RUNS);
  const first = firstOf(recent);
  const timed =
    first === undefined
      ? 0
      : inWindow.filter(
          (each) => each.beganAt.getTime() >= first.beganAt.getTime(),
        ).length;

  if (
    !meetsEvidence(recent) ||
    medianShareOf(recent) < SLOW_SETUP_SHARE_PERCENT
  ) {
    return { kind: 'measured', findings: [] };
  }

  return {
    kind: 'measured',
    findings: [
      findingOf({
        station: input.station,
        runs: recent,
        read: timed,
        threshold: SLOW_SETUP_SHARE_PERCENT,
        afterFix: false,
      }),
    ],
  };
};

const settleWindowOf = (runs: readonly MeasuredRun[]): MeasuredRun[] | null => {
  const tasks = new Set<string>();

  for (const [index, each] of runs.entries()) {
    tasks.add(each.taskId.value);

    if (index + 1 >= RULE.settle.runs && tasks.size >= RULE.evidence.tasks) {
      return runs.slice(0, index + 1);
    }
  }

  return null;
};

const waitingOf = (afterFix: readonly MeasuredRun[]): UsageSettlingProgress =>
  afterFix.length >= RULE.settle.runs
    ? { runs: RULE.settle.runs, tasks: null, waitingFor: 'another-task' }
    : { runs: afterFix.length, tasks: null, waitingFor: 'runs' };

export const slowSetupSettling = (input: {
  station: UsageStation;
  read: SetupTimesRead;
  finding: UsageFinding;
  progress: UsageSettlingProgress;
  fixingSince: Date;
  now: Date;
}): UsageSettling => {
  const { read, fixingSince } = input;
  const bound = fixingSince.getTime() + SLOW_SETUP_SETTLE_WITHIN_MS;
  const over = input.now.getTime() >= bound;

  if (read.kind !== 'read') {
    return over
      ? { kind: 'incomparable' }
      : { kind: 'waiting', progress: input.progress };
  }

  const inWindow = inStartOrder(
    read.runs.filter(
      (each) =>
        each.beganAt.getTime() > fixingSince.getTime() &&
        each.beganAt.getTime() <= bound,
    ),
  );
  const afterFix = measured(inWindow);
  const window = settleWindowOf(afterFix);

  if (!window) {
    return over
      ? { kind: 'incomparable' }
      : { kind: 'waiting', progress: waitingOf(afterFix) };
  }

  const { threshold } = input.finding.measure;

  if (medianShareOf(window) < threshold) {
    return { kind: 'under' };
  }

  const last = window[window.length - 1];

  return {
    kind: 'over',
    finding: findingOf({
      station: input.station,
      runs: window,
      read: inWindow.filter(
        (each) => each.beganAt.getTime() <= last.beganAt.getTime(),
      ).length,
      threshold,
      afterFix: true,
    }),
  };
};
