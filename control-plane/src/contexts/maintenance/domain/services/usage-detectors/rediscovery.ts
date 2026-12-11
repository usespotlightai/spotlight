import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  DIGEST_LIMITS,
  type EarlyRead,
  earlyReadKeyOf,
  type RunDigest,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { digestedRunsOf } from '@maintenance/domain/services/digested-runs';
import {
  counted,
  cut,
  listed,
  medianOf,
  plural,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import { moneyOf } from '@maintenance/domain/services/usage-detectors/money';
import type { RecordedRunsRead } from '@maintenance/domain/value-objects/digest-read';
import type {
  EarlyReadsRead,
  RunEarlyReads,
} from '@maintenance/domain/value-objects/early-reads-run';
import {
  type FindingProse,
  listedParts,
  type ProsePart,
  station as stationPart,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import { addedCosts } from '@maintenance/domain/value-objects/run-trail';
import {
  DAY_MS,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_EXAMPLE_STEPS,
  MAX_FINDING_EXAMPLES,
  MAX_FINDING_TARGETS,
  type UsageFact,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageStation } from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import { firstOf } from '@shared-kernel/domain/item-at';

const DETECTOR = 'rediscovery';

const RULE = USAGE_DETECTOR_RULES[DETECTOR];

export const REDISCOVERY_WINDOW_RUNS = 30;

export const REDISCOVERY_RECENT_WITHIN_MS = 14 * DAY_MS;

export const REDISCOVERY_SHARE_PERCENT = 60;

export const REDISCOVERY_SETTLE_PERCENT = 50;

export const REDISCOVERY_SETTLE_WITHIN_MS = 28 * DAY_MS;

const SHOWN_READS = 5;

const SHOWN_IN_EXAMPLE = 3;

const MAX_SHOWN_TARGET = 120;

const PERCENT = 100;

export const keepsEarlyReadsFor = (retentionMs: number): boolean =>
  retentionMs >= REDISCOVERY_RECENT_WITHIN_MS &&
  retentionMs >= REDISCOVERY_SETTLE_WITHIN_MS;

interface MeasuredRun extends RunEarlyReads {
  readonly early: NonNullable<RunEarlyReads['early']>;
}

interface RepeatedRead {
  readonly read: EarlyRead;
  readonly runs: number;
  readonly tasks: ReadonlySet<string>;
}

export const runEarlyReadsOf = (
  digests: readonly RunDigest[],
): RunEarlyReads['early'] => {
  const ordered = [...digests]
    .sort((a, b) => a.attempt - b.attempt)
    .flatMap((each) => (each.earlyReads ? [each.earlyReads] : []));
  const changedAt = ordered.findIndex((each) => each.changed);
  const read = changedAt === -1 ? ordered : ordered.slice(0, changedAt + 1);

  if (read.length === 0) {
    return null;
  }

  const byKey = new Map<string, EarlyRead>();

  for (const each of read.flatMap((early) => early.reads)) {
    const key = earlyReadKeyOf(each);
    const known = byKey.get(key);

    byKey.set(
      key,
      known ? { ...known, calls: known.calls + each.calls } : each,
    );
  }

  return {
    reads: [...byKey.values()],
    calls: read.reduce((sum, each) => sum + each.calls, 0),
    cost: read.some((each) => each.cost === null)
      ? null
      : addedCosts(read.map((each) => each.cost)),
    changed: changedAt !== -1,
    droppedReads: read.reduce((sum, each) => sum + each.droppedReads, 0),
  };
};

export const earlyReadsReadOf = (
  recorded: RecordedRunsRead,
  since: Date,
): EarlyReadsRead => {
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
      early: runEarlyReadsOf(digests),
    })),
  };
};

export const earlyReadsReadSince = (
  now: Date,
  fixingSince: readonly Date[],
): Date =>
  new Date(
    Math.min(
      now.getTime() - REDISCOVERY_RECENT_WITHIN_MS,
      ...fixingSince.map((each) => each.getTime()),
    ),
  );

const inStartOrder = <Run extends RunEarlyReads>(runs: readonly Run[]): Run[] =>
  [...runs].sort(
    (a, b) =>
      a.beganAt.getTime() - b.beganAt.getTime() ||
      a.runId.value.localeCompare(b.runId.value),
  );

const changing = (runs: readonly RunEarlyReads[]): RunEarlyReads[] =>
  runs.filter((each) => each.early === null || each.early.changed);

const measured = (runs: readonly RunEarlyReads[]): MeasuredRun[] =>
  runs.flatMap((each) => (each.early ? [{ ...each, early: each.early }] : []));

const tasksOf = (runs: readonly RunEarlyReads[]): number =>
  new Set(runs.map((each) => each.taskId.value)).size;

const repeatedReadsOf = (runs: readonly MeasuredRun[]): RepeatedRead[] => {
  const counts = new Map<string, RepeatedRead>();

  for (const run of runs) {
    for (const read of run.early.reads) {
      const key = earlyReadKeyOf(read);
      const known = counts.get(key);

      counts.set(key, {
        read,
        runs: (known?.runs ?? 0) + 1,
        tasks: new Set([...(known?.tasks ?? []), run.taskId.value]),
      });
    }
  }

  return [...counts.values()].sort(
    (a, b) =>
      b.runs - a.runs ||
      earlyReadKeyOf(a.read).localeCompare(earlyReadKeyOf(b.read)),
  );
};

const percentOf = (count: number, of: number): number => (count / of) * PERCENT;

const shownOf = (read: EarlyRead): string =>
  cut(
    read.kind === 'read' ? read.target : `${read.tool} "${read.target}"`,
    MAX_SHOWN_TARGET,
  );

const readsIn = (
  run: MeasuredRun,
  found: readonly RepeatedRead[],
): EarlyRead[] => {
  const own = new Map(
    run.early.reads.map((each) => [earlyReadKeyOf(each), each]),
  );

  return found.flatMap((each) => {
    const read = own.get(earlyReadKeyOf(each.read));

    return read ? [read] : [];
  });
};

const stepsOf = (run: MeasuredRun, found: readonly RepeatedRead[]): number[] =>
  [...new Set(readsIn(run, found).map((each) => each.firstStep))]
    .sort((a, b) => a - b)
    .slice(0, MAX_EXAMPLE_STEPS);

interface MedianCost {
  readonly amount: number;
  readonly currency: string;
  readonly runs: number;
}

const medianCostOf = (runs: readonly MeasuredRun[]): MedianCost | null => {
  const costs = runs.flatMap((each) =>
    each.early.cost ? [each.early.cost] : [],
  );
  const currencies = new Set(costs.map((each) => each.currency));
  const currency = firstOf([...currencies]);

  if (costs.length === 0 || currencies.size !== 1 || currency === undefined) {
    return null;
  }

  const amounts = costs.map((each) => each.amount).sort((a, b) => a - b);
  const middle = Math.floor(amounts.length / 2);
  const amount =
    amounts.length % 2 === 1
      ? (amounts[middle] ?? 0)
      : ((amounts[middle - 1] ?? 0) + (amounts[middle] ?? 0)) / 2;

  return { amount, currency, runs: costs.length };
};

const costFactOf = (runs: readonly MeasuredRun[]): UsageFact[] => {
  const cost = medianCostOf(runs);

  return cost === null
    ? []
    : [
        {
          label: 'Cost before the first change',
          value: `${moneyOf(cost.amount, cost.currency)} per run, median over ${counted(cost.runs, 'run', 'runs')}`,
        },
      ];
};

const unmeasuredFactOf = (input: {
  readonly measured: number;
  readonly read: number;
}): UsageFact[] =>
  input.read === input.measured
    ? []
    : [
        {
          label: 'Runs not read',
          value: `${input.read - input.measured} of ${input.read} runs could not be read, left out`,
        },
      ];

const droppedFactOf = (
  runs: readonly MeasuredRun[],
  which: string,
): UsageFact[] => {
  const over = runs.filter((each) => each.early.droppedReads > 0).length;

  return over === 0
    ? []
    : [
        {
          label: 'Runs with more reads than were kept',
          value: `${over} of ${which} read more than ${DIGEST_LIMITS.earlyReads} things before their first change. Only their first ${DIGEST_LIMITS.earlyReads} count, so the shares can be higher`,
        },
      ];
};

const unmeasuredProseOf = (input: {
  readonly measured: number;
  readonly read: number;
}): ProsePart[] => {
  const left = input.read - input.measured;

  return left === 0
    ? []
    : [
        text(' '),
        value(left),
        text(' of '),
        value(input.read),
        text(
          ` ${plural(input.read, 'run', 'runs')} could not be read, so Spotlight leaves ${plural(left, 'it', 'them')} out.`,
        ),
      ];
};

const detailProseOf = (
  runs: readonly MeasuredRun[],
  repeating: readonly MeasuredRun[],
): ProsePart[] => {
  const cost = medianCostOf(repeating);
  const dropped = runs.filter((each) => each.early.droppedReads > 0).length;
  const calls = medianOf(repeating.map((each) => each.early.calls));

  return [
    text('Before their first change, these runs make '),
    value(calls),
    text(` ${plural(calls, 'call', 'calls')}, median.`),
    ...(cost === null
      ? []
      : [
          text(' That costs '),
          value(moneyOf(cost.amount, cost.currency)),
          text(' per run, median.'),
        ]),
    ...(dropped === 0
      ? []
      : [
          text(' '),
          value(dropped),
          text(
            ` ${plural(dropped, 'run reads', 'runs read')} more than ${DIGEST_LIMITS.earlyReads} things first. Only the first ${DIGEST_LIMITS.earlyReads} count, so the shares can be higher.`,
          ),
        ]),
  ];
};

const proseOf = (input: {
  station: UsageStation;
  runs: readonly MeasuredRun[];
  found: readonly RepeatedRead[];
  repeating: readonly MeasuredRun[];
  read: number;
  threshold: number;
  share: number;
  which: string;
}): FindingProse => {
  const { runs, found, threshold } = input;
  const shown = found.slice(0, SHOWN_READS);
  const more = found.length - shown.length;
  const files = found.every((each) => each.read.kind === 'read');

  return {
    headline: `${input.station.name} runs read the same ${files ? 'files' : 'things'} before they change anything`,
    paragraphs: [
      [
        text('Runs at '),
        stationPart(input.station),
        text(' read '),
        ...listedParts([
          ...shown.map((each) => [value(shownOf(each.read))]),
          ...(more > 0 ? [[value(more), text(' more')]] : []),
        ]),
        text(' before their first change. The most repeated read is in '),
        value(`${input.share}%`),
        text(` of ${input.which}, and `),
        value(input.repeating.length),
        text(
          ` of ${counted(runs.length, 'run', 'runs')} ${plural(input.repeating.length, 'makes', 'make')} one or more of these reads. The limit is `,
        ),
        value(`${threshold}%`),
        text(' of the runs on '),
        value(RULE.evidence.tasks),
        text(` ${plural(RULE.evidence.tasks, 'task', 'tasks')}.`),
        ...unmeasuredProseOf({ measured: runs.length, read: input.read }),
      ],
      detailProseOf(runs, input.repeating),
    ],
    share: null,
    proposal: [
      text(
        `Add what these ${files ? 'files hold' : 'reads find'} to the team memory, so that the runs know where to start. Check the draft before you approve it.`,
      ),
    ],
    examplesLead: 'Runs that read them first',
  };
};

const exampleNoteOf = (
  run: MeasuredRun,
  found: readonly RepeatedRead[],
): string => {
  const reads = readsIn(run, found);
  const shown = reads.slice(0, SHOWN_IN_EXAMPLE).map(shownOf);
  const more = reads.length - shown.length;
  const cost = run.early.cost
    ? ` and ${moneyOf(run.early.cost.amount, run.early.cost.currency)}`
    : '';

  return `Read ${listed(more > 0 ? [...shown, `${more} more`] : shown)} in ${counted(run.early.calls, 'call', 'calls')}${cost} before its first change`;
};

const findingOf = (input: {
  station: UsageStation;
  runs: readonly MeasuredRun[];
  found: readonly RepeatedRead[];
  read: number;
  threshold: number;
  afterFix: boolean;
}): UsageFinding => {
  const { station, runs, found, threshold } = input;
  const [top] = found;
  const share = Math.round(percentOf(top.runs, runs.length));
  const repeating = runs.filter((each) => readsIn(each, found).length > 0);
  const which = input.afterFix
    ? `the ${counted(runs.length, 'run', 'runs')} after the memory`
    : `the last ${counted(runs.length, 'run', 'runs')}`;
  const shown = found.slice(0, SHOWN_READS);
  const more = found.length - shown.length;
  const examples = [...repeating]
    .sort(
      (a, b) =>
        b.beganAt.getTime() - a.beganAt.getTime() ||
        b.runId.value.localeCompare(a.runId.value),
    )
    .filter(
      (each, index, all) =>
        all.findIndex((other) => other.taskId.equals(each.taskId)) === index,
    )
    .slice(0, MAX_FINDING_EXAMPLES);

  return UsageFinding.found({
    detector: DETECTOR,
    stationId: station.id,
    subject: null,
    summary: `${station.name} runs read ${shownOf(top.read)}${found.length > 1 ? ` and ${found.length - 1} more` : ''} before their first change in ${share}% of ${which}`,
    proposal:
      'Remember where the runs start, and add what these files hold to the memory before you approve it',
    measure: {
      value: share,
      threshold,
      unit: '% of runs',
      currency: null,
    },
    runs: runs.length,
    tasks: tasksOf(runs),
    from: runs[0].beganAt,
    to: runs[runs.length - 1].beganAt,
    agentFingerprint: null,
    facts: [
      {
        label: 'Read before the first change',
        value: listed([
          ...shown.map(
            (each) =>
              `${shownOf(each.read)} in ${each.runs} of ${runs.length} runs`,
          ),
          ...(more > 0 ? [`${more} more`] : []),
        ]),
      },
      {
        label: 'Runs that repeat them',
        value: `${repeating.length} of ${which} make one or more of these reads before they change anything`,
      },
      {
        label: 'Calls before the first change',
        value: `${medianOf(repeating.map((each) => each.early.calls))} per run, median`,
      },
      ...costFactOf(repeating),
      ...droppedFactOf(runs, which),
      ...unmeasuredFactOf({ measured: runs.length, read: input.read }),
    ],
    prose: proseOf({
      station,
      runs,
      found,
      repeating,
      read: input.read,
      threshold,
      share,
      which,
    }),
    examples: examples.map((each) => ({
      runId: each.runId,
      taskId: each.taskId,
      beganAt: each.beganAt,
      note: exampleNoteOf(each, found),
      output: null,
      steps: stepsOf(each, found),
    })),
    namedTasks: [],
    targets: found.map((each) => earlyReadKeyOf(each.read)),
  });
};

const meetsEvidence = (runs: readonly RunEarlyReads[]): boolean =>
  runs.length >= RULE.evidence.runs && tasksOf(runs) >= RULE.evidence.tasks;

const foundIn = (
  runs: readonly MeasuredRun[],
  threshold: number,
): RepeatedRead[] =>
  repeatedReadsOf(runs)
    .filter(
      (each) =>
        percentOf(each.runs, runs.length) >= threshold &&
        each.tasks.size >= RULE.evidence.tasks,
    )
    .slice(0, MAX_FINDING_TARGETS);

export type RediscoveryFindings =
  | { readonly kind: 'measured'; readonly findings: readonly UsageFinding[] }
  | { readonly kind: 'unmeasured' };

export const rediscoveryFindings = (input: {
  station: UsageStation;
  read: EarlyReadsRead;
  now: Date;
}): RediscoveryFindings => {
  const { read, now } = input;

  if (read.kind !== 'read') {
    return { kind: 'unmeasured' };
  }

  const since = now.getTime() - REDISCOVERY_RECENT_WITHIN_MS;
  const inWindow = inStartOrder(
    changing(read.runs).filter(
      (each) =>
        each.beganAt.getTime() >= since &&
        each.beganAt.getTime() <= now.getTime(),
    ),
  );
  const recent = measured(inWindow).slice(-REDISCOVERY_WINDOW_RUNS);
  const first = firstOf(recent);
  const found = foundIn(recent, REDISCOVERY_SHARE_PERCENT);

  if (first === undefined || !meetsEvidence(recent) || found.length === 0) {
    return { kind: 'measured', findings: [] };
  }

  return {
    kind: 'measured',
    findings: [
      findingOf({
        station: input.station,
        runs: recent,
        found,
        read: inWindow.filter(
          (each) => each.beganAt.getTime() >= first.beganAt.getTime(),
        ).length,
        threshold: REDISCOVERY_SHARE_PERCENT,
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

export const rediscoverySettling = (input: {
  station: UsageStation;
  targets: readonly string[];
  read: EarlyReadsRead;
  progress: UsageSettlingProgress;
  fixingSince: Date;
  inPlaceSince: Date | null;
  now: Date;
}): UsageSettling => {
  const { read, fixingSince, inPlaceSince } = input;
  const inPlaceBy = fixingSince.getTime() + REDISCOVERY_SETTLE_WITHIN_MS;
  const from =
    inPlaceSince === null
      ? null
      : Math.max(fixingSince.getTime(), inPlaceSince.getTime());

  if (from === null || from > inPlaceBy) {
    return input.now.getTime() >= inPlaceBy
      ? { kind: 'incomparable' }
      : { kind: 'waiting', progress: input.progress };
  }

  const bound = from + REDISCOVERY_SETTLE_WITHIN_MS;
  const over = input.now.getTime() >= bound;

  if (read.kind !== 'read') {
    return over
      ? { kind: 'incomparable' }
      : { kind: 'waiting', progress: input.progress };
  }

  const inWindow = inStartOrder(
    changing(read.runs).filter(
      (each) =>
        each.beganAt.getTime() > from && each.beganAt.getTime() <= bound,
    ),
  );
  const afterFix = measured(inWindow);
  const window = settleWindowOf(afterFix);

  if (!window) {
    return over
      ? { kind: 'incomparable' }
      : { kind: 'waiting', progress: waitingOf(afterFix) };
  }

  const targets = new Set(input.targets);
  const found = foundIn(window, REDISCOVERY_SETTLE_PERCENT).filter((each) =>
    targets.has(earlyReadKeyOf(each.read)),
  );

  if (found.length === 0) {
    return { kind: 'under' };
  }

  const last = window[window.length - 1];

  return {
    kind: 'over',
    finding: findingOf({
      station: input.station,
      runs: window,
      found,
      read: inWindow.filter(
        (each) => each.beganAt.getTime() <= last.beganAt.getTime(),
      ).length,
      threshold: REDISCOVERY_SETTLE_PERCENT,
      afterFix: true,
    }),
  };
};
