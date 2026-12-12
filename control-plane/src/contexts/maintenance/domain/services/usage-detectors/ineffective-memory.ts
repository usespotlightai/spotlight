import type {
  MemoryHold,
  UsageSettling,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  counted as countedOf,
  plural,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import {
  inStartOrder,
  tasksOf,
} from '@maintenance/domain/services/usage-detectors/usage-detection';
import type { CorrectedRuns } from '@maintenance/domain/value-objects/corrected-runs.vo';
import {
  type FindingProse,
  type ProsePart,
  station as stationPart,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import { withoutHarnessTags } from '@maintenance/domain/value-objects/harness-tags';
import {
  DAY_MS,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_FINDING_EXAMPLES,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  MemoryReview,
  UsageMemory,
  UsageRun,
  UsageStation,
} from '@maintenance/domain/value-objects/usage-run';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const EVIDENCE = USAGE_DETECTOR_RULES['ineffective-memory'].evidence;

export const INEFFECTIVE_MEMORY_WINDOW_RUNS = 60;

export const MIN_EFFECT = 0.1;

export const INEFFECTIVE_MEMORY_BEFORE_RUNS = 60;

export const INEFFECTIVE_MEMORY_BEFORE_DAYS = 30;

const MIN_UNSUCCESSFUL_WITHOUT = 3;

const MIN_SUCCEEDED_WITHOUT = 3;

const ONE_SIDED_ALPHA = 0.025;

const Z_95 = 1.959963984540054;

const MAX_FIRST_LINE = 60;

export const REACH_FACTS = {
  briefed: 'Briefed',
  duringRun: 'Read during the run',
} as const;

export interface Share {
  readonly succeeded: number;
  readonly runs: number;
}

export interface Interval {
  readonly lower: number;
  readonly upper: number;
}

export const wilsonInterval = (share: Share): Interval => {
  const { succeeded, runs } = share;
  const z2 = Z_95 * Z_95;
  const p = succeeded / runs;
  const scale = 1 + z2 / runs;
  const centre = (p + z2 / (2 * runs)) / scale;
  const half =
    (Z_95 / scale) * Math.sqrt((p * (1 - p)) / runs + z2 / (4 * runs * runs));

  return {
    lower: Math.max(0, centre - half),
    upper: Math.min(1, centre + half),
  };
};

export const differenceInterval = (withIt: Share, without: Share): Interval => {
  const p1 = withIt.succeeded / withIt.runs;
  const p2 = without.succeeded / without.runs;
  const one = wilsonInterval(withIt);
  const two = wilsonInterval(without);
  const difference = p1 - p2;

  return {
    lower:
      difference - Math.sqrt((p1 - one.lower) ** 2 + (two.upper - p2) ** 2),
    upper:
      difference + Math.sqrt((one.upper - p1) ** 2 + (p2 - two.lower) ** 2),
  };
};

const lastWindowOf = (runs: readonly UsageRun[]): UsageRun[] =>
  inStartOrder(runs).slice(-INEFFECTIVE_MEMORY_WINDOW_RUNS);

const briefedWith = (run: UsageRun, memoryId: string): boolean =>
  run.memories.briefed.includes(memoryId);

const readDuringRun = (run: UsageRun, memoryId: string): boolean =>
  run.memories.duringRun.includes(memoryId);

const reached = (run: UsageRun, memoryId: string): boolean =>
  briefedWith(run, memoryId) || readDuringRun(run, memoryId);

// A run counts only when it succeeded without a person first correcting it: a
// correction round is the whole effect of a memory that misleads every run.
const succeededUncorrected = (
  run: UsageRun,
  corrected: CorrectedRuns,
): boolean => run.succeeded === true && !corrected.has(run.runId);

const shareOf = (
  runs: readonly UsageRun[],
  corrected: CorrectedRuns,
): Share => ({
  succeeded: runs.filter((each) => succeededUncorrected(each, corrected))
    .length,
  runs: runs.length,
});

const logFactorialOf = (count: number): number => {
  let sum = 0;

  for (let factor = 2; factor <= count; factor++) {
    sum += Math.log(factor);
  }

  return sum;
};

const logChoose = (count: number, chosen: number): number =>
  logFactorialOf(count) -
  logFactorialOf(chosen) -
  logFactorialOf(count - chosen);

// Fisher's exact test, one-sided: the chance that, were the memory without
// effect, the runs with it would succeed as seldom as they did or less.
export const exactLowerTail = (withIt: Share, without: Share): number => {
  const runs = withIt.runs + without.runs;
  const succeeded = withIt.succeeded + without.succeeded;
  let tail = 0;

  for (
    let given = Math.max(0, succeeded - without.runs);
    given <= withIt.succeeded;
    given++
  ) {
    tail += Math.exp(
      logChoose(withIt.runs, given) +
        logChoose(without.runs, succeeded - given) -
        logChoose(runs, succeeded),
    );
  }

  return Math.min(1, tail);
};

export const memoriesBriefingRuns = (runs: readonly UsageRun[]): string[] => {
  const counts = new Map<string, number>();

  for (const run of lastWindowOf(runs)) {
    for (const memoryId of new Set(run.memories.briefed)) {
      counts.set(memoryId, (counts.get(memoryId) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .filter(([, count]) => count >= EVIDENCE.runs)
    .map(([memoryId]) => memoryId)
    .sort();
};

const briefedIn = (
  memory: UsageMemory,
  window: readonly UsageRun[],
): UsageRun[] => window.filter((each) => briefedWith(each, memory.id));

const judgeable = (withIt: readonly UsageRun[]): boolean =>
  withIt.length >= EVIDENCE.runs && tasksOf(withIt) >= EVIDENCE.tasks;

const withoutSince = (
  memory: UsageMemory,
  window: readonly UsageRun[],
): UsageRun[] =>
  window.filter(
    (each) =>
      !reached(each, memory.id) &&
      each.beganAt.getTime() >= memory.activeSince.getTime(),
  );

export interface RunsBefore {
  readonly before: Date;
  readonly from: Date;
  readonly setups: readonly string[];
}

const runsBeforeAt = (
  memory: UsageMemory,
  window: readonly UsageRun[],
): RunsBefore | null => {
  const withIt = briefedIn(memory, window);

  if (
    !memory.active ||
    !judgeable(withIt) ||
    withoutSince(memory, window).length >= EVIDENCE.runs
  ) {
    return null;
  }

  return {
    before: memory.activeSince,
    from: new Date(
      memory.activeSince.getTime() - INEFFECTIVE_MEMORY_BEFORE_DAYS * DAY_MS,
    ),
    setups: [
      ...new Set(withIt.flatMap((each) => each.agentFingerprint ?? [])),
    ].sort(),
  };
};

// The runs from before the memory to compare with, when it reached too many
// runs since it was approved to leave 10 without it; null when the runs since
// it was approved can be judged on their own.
export const runsBeforeOf = (
  memory: UsageMemory,
  runs: readonly UsageRun[],
): RunsBefore | null => runsBeforeAt(memory, lastWindowOf(runs));

// A memory that reaches (nearly) every run at its station leaves too few runs
// without it since it was approved to compare with, so it is compared with
// the station's runs from before it was approved instead. That comparison is
// over time, so it is confounded by whatever else changed since: the kind of
// task, the repository, the people reviewing. Only runs on the very agent
// setup the briefed runs ran on count (the setup's fingerprint leaves the
// memories out), from the 30 days before the memory was approved, so the
// memory is the one change to the agent itself; the finding says the
// comparison is over time.
const withoutBefore = (
  memory: UsageMemory,
  wanted: RunsBefore,
  before: readonly UsageRun[],
): UsageRun[] =>
  inStartOrder(before)
    .filter(
      (each) =>
        each.beganAt.getTime() < wanted.before.getTime() &&
        each.beganAt.getTime() >= wanted.from.getTime() &&
        each.agentFingerprint !== null &&
        wanted.setups.includes(each.agentFingerprint) &&
        !reached(each, memory.id),
    )
    .slice(-INEFFECTIVE_MEMORY_BEFORE_RUNS);

interface Comparison {
  readonly window: readonly UsageRun[];
  readonly withIt: readonly UsageRun[];
  readonly since: readonly UsageRun[];
  readonly before: readonly UsageRun[];
  readonly corrected: CorrectedRuns;
  readonly interval: Interval;
}

// It does not help: at best it adds under 10 points, while the runs without
// it failed often enough that it had room to help.
const helpsTooLittle = (without: Share, interval: Interval): boolean =>
  without.runs - without.succeeded >= MIN_UNSUCCESSFUL_WITHOUT &&
  interval.upper < MIN_EFFECT;

// It makes runs worse: even at best they succeed less often with it, on
// as many runs without it as with it, which succeeded often enough to
// show it, and the exact test agrees, since the interval alone is too
// generous on few runs.
const makesWorse = (
  withIt: Share,
  without: Share,
  interval: Interval,
): boolean =>
  without.runs >= EVIDENCE.runs &&
  without.succeeded >= MIN_SUCCEEDED_WITHOUT &&
  interval.upper < 0 &&
  exactLowerTail(withIt, without) < ONE_SIDED_ALPHA;

const comparisonOf = (input: {
  memory: UsageMemory;
  window: readonly UsageRun[];
  before: readonly UsageRun[];
  corrected: CorrectedRuns;
}): Comparison | null => {
  const { memory, window, corrected } = input;
  const withIt = briefedIn(memory, window);

  if (!judgeable(withIt)) {
    return null;
  }

  const since = withoutSince(memory, window);
  const wanted = runsBeforeAt(memory, window);
  const before = wanted ? withoutBefore(memory, wanted, input.before) : [];

  if (since.length + before.length === 0) {
    return null;
  }

  const withShare = shareOf(withIt, corrected);
  const withoutShare = shareOf([...before, ...since], corrected);
  const interval = differenceInterval(withShare, withoutShare);

  return helpsTooLittle(withoutShare, interval) ||
    makesWorse(withShare, withoutShare, interval)
    ? { window, withIt, since, before, corrected, interval }
    : null;
};

const firstLineOf = (body: string): string => {
  const line =
    body
      .split('\n')
      .map((each) => each.trim())
      .find((each) => each.length > 0) ?? '';

  return line.length > MAX_FIRST_LINE
    ? `${line.slice(0, MAX_FIRST_LINE - 1).trimEnd()}…`
    : line;
};

const percentOf = (share: Share): number =>
  Math.round((share.succeeded / share.runs) * 100);

const succeededOf = (share: Share, since: string): string =>
  `${share.succeeded} of ${share.runs} runs${since} (${percentOf(share)}%)`;

const succeededWithoutOf = (comparison: Comparison): string => {
  const { since, before, corrected } = comparison;
  const share = shareOf([...before, ...since], corrected);

  return before.length === 0
    ? succeededOf(share, ' since it was approved')
    : `${succeededOf(share, '')}: ${since.length} since it was approved, ${before.length} before it on the same agent setup`;
};

const pointsOf = (points: number): string => {
  if (points === 0) {
    return 'No difference';
  }

  const size = Math.abs(points);

  return `${countedOf(size, 'point', 'points')} ${points > 0 ? 'higher' : 'lower'}`;
};

export const bestCaseOf = (upper: number): string => {
  const tenths = Math.trunc(upper * 1000);

  if (tenths === 0) {
    return 'No difference';
  }

  return `${(Math.abs(tenths) / 10).toFixed(1)} points ${tenths > 0 ? 'higher' : 'lower'}`;
};

const boundProseOf = (upper: number): ProsePart[] => {
  const tenths = upper > 0 ? Math.ceil(upper * 1000) : Math.trunc(upper * 1000);
  const points = `${(Math.abs(tenths) / 10).toFixed(1)} points`;

  if (tenths === 0) {
    return [
      text('With 95% confidence, the memory does not raise the success share.'),
    ];
  }

  return tenths > 0
    ? [
        text('With 95% confidence, the memory raises the success share by '),
        value(points),
        text(' at most.'),
      ]
    : [
        text('With 95% confidence, the memory lowers the success share by '),
        value(points),
        text(' or more.'),
      ];
};

const proseOf = (input: {
  station: UsageStation;
  memory: UsageMemory;
  comparison: Comparison;
}): FindingProse => {
  const { station, memory, comparison } = input;
  const { window, withIt, since, before, corrected, interval } = comparison;
  const withShare = shareOf(withIt, corrected);
  const withoutShare = shareOf([...before, ...since], corrected);
  const worse = makesWorse(withShare, withoutShare, interval);
  const firstLine = firstLineOf(memory.body);
  const readDuring = window.filter((each) =>
    readDuringRun(each, memory.id),
  ).length;

  return {
    headline: worse
      ? `${station.name} runs do worse with the memory ${memory.handle}`
      : `${station.name} runs do no better with the memory ${memory.handle}`,
    paragraphs: [
      [
        text('The memory '),
        value(memory.handle),
        ...(nonEmpty(withoutHarnessTags(firstLine).trim())
          ? [
              text(' says “'),
              value(firstLine),
              text(/[.!?…]$/u.test(firstLine) ? '” It' : '”. It'),
            ]
          : []),
        text(' briefed '),
        value(withIt.length),
        text(` of the last ${window.length} runs at `),
        stationPart(station),
        text('. '),
        value(withShare.succeeded),
        text(` of these runs succeeded with no correction. That is `),
        value(`${percentOf(withShare)}%`),
        text('. Without the memory, '),
        value(withoutShare.succeeded),
        text(' of '),
        value(withoutShare.runs),
        text(
          ` ${plural(withoutShare.runs, 'run', 'runs')} succeeded with no correction. That is `,
        ),
        value(`${percentOf(withoutShare)}%`),
        text('. To help, a memory must raise the success share by '),
        value(`${Math.round(MIN_EFFECT * 100)} points`),
        text(' or more.'),
      ],
      [
        ...boundProseOf(interval.upper),
        ...(before.length === 0
          ? []
          : [
              text(' '),
              value(before.length),
              text(
                ' of the runs without it began before the memory was approved. Other changes since then can cause part of the difference.',
              ),
            ]),
        text(' The agents read the memory during '),
        value(readDuring),
        text(` of the last ${window.length} runs.`),
      ],
    ],
    share: null,
    proposal: null,
    examplesLead: 'Runs briefed with it',
  };
};

const exampleNoteOf = (run: UsageRun, corrected: CorrectedRuns): string => {
  if (!run.succeeded) {
    return 'Did not succeed, briefed with it';
  }

  return succeededUncorrected(run, corrected)
    ? 'Succeeded, briefed with it'
    : 'Succeeded after a correction, briefed with it';
};

const findingOf = (input: {
  station: UsageStation;
  memory: UsageMemory;
  comparison: Comparison;
}): UsageFinding => {
  const { station, memory, comparison } = input;
  const { window, withIt, since, before, corrected, interval } = comparison;
  const withShare = shareOf(withIt, corrected);
  const withoutShare = shareOf([...before, ...since], corrected);
  const uncorrected = (run: UsageRun) => succeededUncorrected(run, corrected);
  const counted = (count: number) =>
    `In ${count} of the last ${window.length} runs`;
  const examples = [...withIt]
    .sort(
      (a, b) =>
        Number(uncorrected(a)) - Number(uncorrected(b)) ||
        b.beganAt.getTime() - a.beganAt.getTime() ||
        b.runId.value.localeCompare(a.runId.value),
    )
    .slice(0, MAX_FINDING_EXAMPLES);
  const [from] = inStartOrder([...before.slice(0, 1), window[0]]);

  return UsageFinding.found({
    detector: 'ineffective-memory',
    stationId: station.id,
    subject: memory.id,
    summary: `${memory.handle} does not help runs at ${station.name}`,
    proposal: null,
    measure: {
      value: withIt.length,
      threshold: EVIDENCE.runs,
      unit: 'runs briefed',
      currency: null,
    },
    runs: withIt.length,
    tasks: tasksOf(withIt),
    from: from.beganAt,
    to: window[window.length - 1].beganAt,
    agentFingerprint: null,
    facts: [
      {
        label: 'Memory',
        value: `${memory.handle}: ${firstLineOf(memory.body)}`,
      },
      {
        label: 'Succeeded with no correction when briefed with it',
        value: succeededOf(withShare, ''),
      },
      {
        label: 'Succeeded with no correction without it',
        value: succeededWithoutOf(comparison),
      },
      {
        label: 'Difference',
        value: pointsOf(percentOf(withShare) - percentOf(withoutShare)),
      },
      {
        label: 'At best',
        value: `${bestCaseOf(interval.upper)}, with 95% confidence`,
      },
      ...(before.length === 0
        ? []
        : [
            {
              label: 'Compared over time',
              value: `${countedOf(before.length, 'run', 'runs')} without it began before it was approved, so other changes since then may account for part of the difference`,
            },
          ]),
      {
        label: REACH_FACTS.briefed,
        value: counted(
          window.filter((each) => briefedWith(each, memory.id)).length,
        ),
      },
      {
        label: REACH_FACTS.duringRun,
        value: counted(
          window.filter((each) => readDuringRun(each, memory.id)).length,
        ),
      },
    ],
    prose: proseOf(input),
    examples: examples.map((each) => ({
      runId: each.runId,
      taskId: each.taskId,
      beganAt: each.beganAt,
      note: exampleNoteOf(each, corrected),
      output: null,
      steps: [],
    })),
    namedTasks: [],
  });
};

export const ineffectiveMemoryFinding = (input: {
  station: UsageStation;
  memory: UsageMemory;
  runs: readonly UsageRun[];
  before: readonly UsageRun[];
  corrected: CorrectedRuns;
}): UsageFinding | null => {
  if (!input.memory.active) {
    return null;
  }

  const comparison = comparisonOf({
    memory: input.memory,
    window: lastWindowOf(input.runs),
    before: input.before,
    corrected: input.corrected,
  });

  return comparison
    ? findingOf({ station: input.station, memory: input.memory, comparison })
    : null;
};

export const memoryHoldOf = (
  review: MemoryReview | null,
  now: Date,
): MemoryHold => {
  switch (review?.state) {
    case 'pending':
    case 'approved':
      return { kind: 'reviewing' };
    case 'rejected':
      return now.getTime() < review.heldUntil.getTime()
        ? { kind: 'kept', by: review.decidedBy, until: review.heldUntil }
        : { kind: 'none' };
    case 'applied':
    case 'lapsed':
    case undefined:
      return { kind: 'none' };
  }
};

export const ineffectiveMemorySettling = (input: {
  memory: UsageMemory | null;
  review: MemoryReview | null;
}): UsageSettling => {
  const { memory, review } = input;

  if (!memory?.active) {
    return { kind: 'under' };
  }

  if (review === null) {
    return { kind: 'incomparable' };
  }

  switch (review.state) {
    case 'pending':
    case 'approved':
      return { kind: 'reviewing' };
    case 'applied':
      return { kind: 'under' };
    case 'rejected':
      return { kind: 'kept', by: review.decidedBy, until: review.heldUntil };
    case 'lapsed':
      return { kind: 'incomparable' };
  }
};
