import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import { reviewsTheHandOver } from '@maintenance/domain/services/agent-review';
import {
  counted,
  plural,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import {
  type FindingProse,
  type ProsePart,
  station as stationPart,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import type {
  HandOffRun,
  SendBackReason,
} from '@maintenance/domain/value-objects/hand-off-run';
import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import {
  DAY_MS,
  settlesAt,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_FINDING_EXAMPLES,
  UsageFinding,
  usageKeyOf,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageStation } from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import { startOf } from '@shared-kernel/domain/cut';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const RULE = USAGE_DETECTOR_RULES['hand-off-bounce'];

const HAND_OFF_BOUNCE_WITHIN_MS = 14 * DAY_MS;

export const HAND_OFF_READ = {
  sentBackCap: 1_000,
  taskRunsCap: 5_000,
};

export type HandOffRead =
  | {
      readonly kind: 'read';
      readonly to: StationId;
      readonly runs: readonly HandOffRun[];
      readonly triggers: ReadonlyMap<string, RunTrigger>;
    }
  | { readonly kind: 'cut'; readonly to: StationId };

type Triggers = ReadonlyMap<string, RunTrigger>;

export interface HandOffWindow {
  readonly from: Date;
  readonly until: Date;
}

export const handOffDetectionWindow = (now: Date): HandOffWindow => ({
  from: new Date(now.getTime() - HAND_OFF_BOUNCE_WITHIN_MS),
  until: now,
});

export const handOffSettleWindow = (input: {
  fixingSince: Date;
  now: Date;
}): HandOffWindow => ({
  from: input.fixingSince,
  until: new Date(
    Math.min(
      input.now.getTime(),
      settlesAt(RULE.settle, input.fixingSince).getTime(),
    ),
  ),
});

export interface HandOffFindings {
  readonly findings: readonly UsageFinding[];
  readonly unmeasured: readonly StationId[];
}

const MAX_REASON_CHARS = 160;

export interface HandOffBounce {
  readonly from: StationId;
  readonly to: StationId;
  readonly taskId: TaskId;
  readonly runId: RunId;
  readonly beganAt: Date;
  readonly passedAt: Date;
  readonly sentBackAt: Date;
  readonly sentBackBy: SentBackBy;
  readonly relayed: boolean;
}

type SentBackBy = 'person' | 'run';

export interface HandOffPair {
  readonly from: UsageStation;
  readonly to: UsageStation;
}

const inStartOrder = (runs: readonly HandOffRun[]): HandOffRun[] =>
  [...runs].sort(
    (a, b) =>
      a.beganAt.getTime() - b.beganAt.getTime() ||
      a.runId.value.localeCompare(b.runId.value),
  );

const byTask = (runs: readonly HandOffRun[]): HandOffRun[][] => {
  const tasks = new Map<string, HandOffRun[]>();

  for (const run of inStartOrder(runs)) {
    tasks.set(run.taskId.value, [...(tasks.get(run.taskId.value) ?? []), run]);
  }

  return [...tasks.values()];
};

interface HandedOff {
  readonly from: StationId;
  readonly to: StationId;
  readonly at: Date;
  // Whether the handed-on work came back to the station that passed it, as Insights' station-success rule answers it.
  readonly cameBack: boolean;
}

interface Bounce {
  readonly at: Date;
  readonly by: SentBackBy;
}

// Where and when the receiving station sent work back to the one that handed it on. Whether that work came back at all, and whether its send-back had a cause outside the run, is Insights' answer (cameBack), never read here.
const bounceOf = (
  run: HandOffRun,
  handedOff: HandedOff,
  next: HandOffRun | undefined,
): Bounce | null => {
  if (!handedOff.cameBack || !run.stationId.equals(handedOff.to)) {
    return null;
  }

  if (run.sentBackAt) {
    if (run.passed?.to.equals(handedOff.from)) {
      return { at: run.sentBackAt, by: 'person' };
    }

    return next?.stationId.equals(handedOff.from) &&
      next.beganAt.getTime() >= run.sentBackAt.getTime()
      ? { at: run.sentBackAt, by: 'person' }
      : null;
  }

  return run.passed?.to.equals(handedOff.from)
    ? { at: run.passed.at, by: 'run' }
    : null;
};

const relayedBy = (
  run: HandOffRun,
  handedOff: HandedOff,
  triggers: Triggers,
): boolean => {
  const trigger = triggers.get(run.runId.value);

  return (
    trigger !== undefined &&
    !reviewsTheHandOver({ from: run.stationId, to: handedOff.from }, trigger)
  );
};

const bouncesOfTask = (
  runs: readonly HandOffRun[],
  triggers: Triggers,
): HandOffBounce[] => {
  const bounces: HandOffBounce[] = [];
  let handedOff: HandedOff | null = null;

  for (const [index, run] of runs.entries()) {
    const sentBack = handedOff
      ? bounceOf(run, handedOff, itemAt(runs, index + 1))
      : null;

    if (handedOff && sentBack) {
      bounces.push({
        from: handedOff.from,
        to: handedOff.to,
        taskId: run.taskId,
        runId: run.runId,
        beganAt: run.beganAt,
        passedAt: handedOff.at,
        sentBackAt: sentBack.at,
        sentBackBy: sentBack.by,
        relayed: sentBack.by === 'run' && relayedBy(run, handedOff, triggers),
      });
      handedOff = null;
    } else if (run.passed) {
      handedOff = {
        from: run.stationId,
        to: run.passed.to,
        at: run.passed.at,
        cameBack: run.cameBack,
      };
    } else if (handedOff && !run.stationId.equals(handedOff.to)) {
      handedOff = null;
    }
  }

  return bounces;
};

export const handOffBounces = (
  runs: readonly HandOffRun[],
  triggers: Triggers = new Map(),
): HandOffBounce[] =>
  byTask(runs).flatMap((each) => bouncesOfTask(each, triggers));

const ofPair =
  (pair: HandOffPair) =>
  (bounce: HandOffBounce): boolean =>
    bounce.from.equals(pair.from.id) && bounce.to.equals(pair.to.id);

const tasksOf = (bounces: readonly HandOffBounce[]): number =>
  new Set(bounces.map((each) => each.taskId.value)).size;

const quoted = (text: string): string => {
  const said = text.replace(/\s+/g, ' ').trim();

  if (said.length <= MAX_REASON_CHARS) {
    return `“${said}”`;
  }

  const cut = startOf(said, MAX_REASON_CHARS);
  const space = cut.lastIndexOf(' ');

  return `“${(space > MAX_REASON_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}…”`;
};

const reasonsOf = (
  reasons: readonly SendBackReason[],
): ReadonlyMap<string, string> => {
  const said = new Map<string, string>();

  for (const reason of reasons) {
    if (reason.text.trim().length > 0 && !said.has(reason.runId.value)) {
      said.set(reason.runId.value, reason.text);
    }
  }

  return said;
};

const examplesOf = (
  bounces: readonly HandOffBounce[],
  said: ReadonlyMap<string, string>,
): HandOffBounce[] => {
  const latest = [...bounces].sort(
    (a, b) =>
      b.sentBackAt.getTime() - a.sentBackAt.getTime() ||
      a.runId.value.localeCompare(b.runId.value),
  );
  const seen = new Set<string>();
  const firstPerTask = latest.filter((each) => {
    const first = !seen.has(each.taskId.value);

    seen.add(each.taskId.value);
    return first;
  });
  const reasonFirst = (relayed: boolean) => {
    const these = firstPerTask.filter((each) => each.relayed === relayed);

    return [
      ...these.filter((each) => said.has(each.runId.value)),
      ...these.filter((each) => !said.has(each.runId.value)),
    ];
  };

  return [...reasonFirst(false), ...reasonFirst(true)].slice(
    0,
    MAX_FINDING_EXAMPLES,
  );
};

const reasonProseOf = (
  bounces: readonly HandOffBounce[],
  said: ReadonlyMap<string, string>,
): ProsePart[] => {
  const runs = bounces.length;
  const given = bounces.filter((each) => said.has(each.runId.value));
  const relayed = bounces.filter((each) => each.relayed).length;
  const latest = firstOf(
    [...given].sort(
      (a, b) =>
        b.sentBackAt.getTime() - a.sentBackAt.getTime() ||
        a.runId.value.localeCompare(b.runId.value),
    ),
  );
  const reason =
    latest === undefined ? undefined : said.get(latest.runId.value);

  return [
    ...(reason === undefined
      ? [text('No run gives a reason.')]
      : [
          value(given.length),
          text(
            ` of ${counted(runs, 'run', 'runs')} ${plural(given.length, 'gives', 'give')} a reason. The latest reason is `,
          ),
          value(quoted(reason)),
          text('.'),
        ]),
    ...(relayed > 0
      ? [
          text(' '),
          value(relayed),
          text(
            ` of ${counted(runs, 'run', 'runs')} went back because a person asked for it.`,
          ),
        ]
      : []),
  ];
};

const proseOf = (input: {
  pair: HandOffPair;
  bounces: readonly HandOffBounce[];
  said: ReadonlyMap<string, string>;
  tasks: number;
  when: string;
}): FindingProse => {
  const { pair, bounces, tasks } = input;
  const runs = bounces.length;

  return {
    headline: `${pair.to.name} sends work from ${pair.from.name} back`,
    paragraphs: [
      [
        stationPart(pair.to),
        text(' sent work from '),
        stationPart(pair.from),
        text(' back on '),
        value(tasks),
        text(` ${plural(tasks, 'task', 'tasks')} ${input.when}. It sent back `),
        value(runs),
        text(` ${plural(runs, 'run', 'runs')} in all. The limit is `),
        value(RULE.evidence.tasks),
        text(` ${plural(RULE.evidence.tasks, 'task', 'tasks')}.`),
      ],
      reasonProseOf(bounces, input.said),
    ],
    share: null,
    proposal: [
      text('Agree on what work from '),
      value(pair.from.name),
      text(' must have before '),
      value(pair.to.name),
      text(' takes it.'),
    ],
    examplesLead: 'Runs sent back',
  };
};

const findingOf = (input: {
  pair: HandOffPair;
  bounces: readonly HandOffBounce[];
  reasons: readonly SendBackReason[];
  afterFix: boolean;
}): UsageFinding => {
  const { pair, bounces } = input;
  const from = pair.from.name;
  const to = pair.to.name;
  const tasks = tasksOf(bounces);
  const said = reasonsOf(input.reasons);
  const given = bounces.filter((each) => said.has(each.runId.value)).length;
  const relayed = bounces.filter((each) => each.relayed).length;
  const when = input.afterFix ? 'since the fix' : 'in the last 14 days';

  return UsageFinding.found({
    detector: 'hand-off-bounce',
    stationId: pair.from.id,
    subject: pair.to.id.value,
    summary: `${to} sent work from ${from} back on ${counted(tasks, 'task', 'tasks')} ${when}`,
    proposal: `Agree on what work from ${from} must have before ${to} takes it`,
    measure: {
      value: tasks,
      threshold: RULE.evidence.tasks,
      unit: 'tasks sent back',
      currency: null,
    },
    runs: bounces.length,
    tasks,
    from: new Date(Math.min(...bounces.map((each) => each.passedAt.getTime()))),
    to: new Date(Math.max(...bounces.map((each) => each.sentBackAt.getTime()))),
    agentFingerprint: null,
    facts: [
      { label: 'Passed on by', value: from },
      { label: 'Sent back by', value: to },
      { label: 'Tasks sent back', value: `${tasks} ${when}` },
      { label: 'Runs sent back', value: String(bounces.length) },
      { label: 'Reasons given', value: `${given} of ${bounces.length}` },
      ...(relayed > 0
        ? [
            {
              label: 'Passed back on a person’s request',
              value: `${relayed} of ${bounces.length}`,
            },
          ]
        : []),
    ],
    prose: proseOf({ pair, bounces, said, tasks, when }),
    examples: examplesOf(bounces, said).map((each) => {
      const reason = said.get(each.runId.value);

      return {
        runId: each.runId,
        taskId: each.taskId,
        beganAt: each.beganAt,
        note:
          reason === undefined
            ? 'Sent back with no reason given'
            : quoted(reason),
        output: null,
        steps: [],
      };
    }),
    namedTasks: [],
  });
};

const meetsTheRule = (bounces: readonly HandOffBounce[]): boolean =>
  bounces.length >= RULE.evidence.runs &&
  tasksOf(bounces) >= RULE.evidence.tasks;

const pairsOf = (
  bounces: readonly HandOffBounce[],
  stations: readonly UsageStation[],
): HandOffPair[] => {
  const pairs = new Map<string, HandOffPair>();

  for (const bounce of bounces) {
    const from = stations.find((each) => each.id.equals(bounce.from));
    const to = stations.find((each) => each.id.equals(bounce.to));
    const key = usageKeyOf('hand-off-bounce', bounce.from, bounce.to.value);

    if (from && to && !pairs.has(key)) {
      pairs.set(key, { from, to });
    }
  }

  return [...pairs.values()];
};

const bouncesOf = (read: HandOffRead): HandOffBounce[] =>
  read.kind === 'read'
    ? handOffBounces(read.runs, read.triggers).filter((each) =>
        each.to.equals(read.to),
      )
    : [];

export const handOffBouncesRead = (
  reads: readonly HandOffRead[],
): HandOffBounce[] => reads.flatMap(bouncesOf);

export const handOffBounceFindings = (input: {
  stations: readonly UsageStation[];
  reads: readonly HandOffRead[];
  reasons: readonly SendBackReason[];
  now: Date;
}): HandOffFindings => {
  const since = input.now.getTime() - HAND_OFF_BOUNCE_WITHIN_MS;
  const recent = handOffBouncesRead(input.reads).filter(
    (each) =>
      each.sentBackAt.getTime() >= since &&
      each.sentBackAt.getTime() <= input.now.getTime(),
  );

  return {
    findings: pairsOf(recent, input.stations).flatMap((pair) => {
      const bounces = recent.filter(ofPair(pair));

      return meetsTheRule(bounces)
        ? [
            findingOf({
              pair,
              bounces,
              reasons: input.reasons,
              afterFix: false,
            }),
          ]
        : [];
    }),
    unmeasured: input.reads.flatMap((each) =>
      each.kind === 'cut' ? [each.to] : [],
    ),
  };
};

export const handOffBounceSettling = (input: {
  pair: HandOffPair;
  read: HandOffRead;
  reasons: readonly SendBackReason[];
  progress: UsageSettlingProgress;
  fixingSince: Date;
  now: Date;
}): UsageSettling => {
  const since = input.fixingSince.getTime();
  const until = settlesAt(RULE.settle, input.fixingSince).getTime();
  const over = input.now.getTime() >= until;

  if (input.read.kind === 'cut') {
    return over
      ? { kind: 'incomparable' }
      : { kind: 'waiting', progress: input.progress };
  }

  const afterFix = bouncesOf(input.read)
    .filter(ofPair(input.pair))
    .filter(
      (each) =>
        each.passedAt.getTime() > since && each.sentBackAt.getTime() <= until,
    );

  if (meetsTheRule(afterFix)) {
    return {
      kind: 'over',
      finding: findingOf({
        pair: input.pair,
        bounces: afterFix,
        reasons: input.reasons,
        afterFix: true,
      }),
    };
  }

  if (over) {
    return { kind: 'under' };
  }

  return {
    kind: 'waiting',
    progress: {
      runs: afterFix.length,
      tasks: tasksOf(afterFix),
      waitingFor: 'window-end',
    },
  };
};
