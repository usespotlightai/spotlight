import type {
  MemoryHold,
  UsageSettling,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  inStartOrder,
  tasksOf,
} from '@maintenance/domain/services/usage-detectors/usage-detection';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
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

const EVIDENCE = USAGE_DETECTOR_RULES['ineffective-memory'].evidence;

export const INEFFECTIVE_MEMORY_WINDOW_RUNS = 60;

export const MIN_EFFECT = 0.1;

const MIN_NOT_ACCEPTED_WITHOUT = 3;

const Z_95 = 1.959963984540054;

const MAX_FIRST_LINE = 60;

export const REACH_FACTS = {
  briefed: 'Briefed',
  duringRun: 'Read during the run',
} as const;

export interface Share {
  readonly accepted: number;
  readonly runs: number;
}

export interface Interval {
  readonly lower: number;
  readonly upper: number;
}

export const wilsonInterval = (share: Share): Interval => {
  const { accepted, runs } = share;
  const z2 = Z_95 * Z_95;
  const p = accepted / runs;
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
  const p1 = withIt.accepted / withIt.runs;
  const p2 = without.accepted / without.runs;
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

const shareOf = (runs: readonly UsageRun[]): Share => ({
  accepted: runs.filter((each) => each.accepted).length,
  runs: runs.length,
});

export const memoriesReachingRuns = (runs: readonly UsageRun[]): string[] => {
  const counts = new Map<string, number>();

  for (const run of lastWindowOf(runs)) {
    for (const memoryId of new Set([
      ...run.memories.briefed,
      ...run.memories.duringRun,
    ])) {
      counts.set(memoryId, (counts.get(memoryId) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .filter(([, count]) => count >= EVIDENCE.runs)
    .map(([memoryId]) => memoryId)
    .sort();
};

interface Comparison {
  readonly window: readonly UsageRun[];
  readonly withIt: readonly UsageRun[];
  readonly without: readonly UsageRun[];
  readonly interval: Interval;
}

const comparisonOf = (
  memory: UsageMemory,
  window: readonly UsageRun[],
): Comparison | null => {
  const withIt = window.filter((each) => reached(each, memory.id));
  const without = window.filter(
    (each) =>
      !reached(each, memory.id) &&
      each.beganAt.getTime() >= memory.activeSince.getTime(),
  );
  const withoutShare = shareOf(without);

  if (
    withIt.length < EVIDENCE.runs ||
    tasksOf(withIt) < EVIDENCE.tasks ||
    withoutShare.runs - withoutShare.accepted < MIN_NOT_ACCEPTED_WITHOUT
  ) {
    return null;
  }

  return {
    window,
    withIt,
    without,
    interval: differenceInterval(shareOf(withIt), withoutShare),
  };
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
  Math.round((share.accepted / share.runs) * 100);

const acceptedOf = (share: Share, since: string): string =>
  `${share.accepted} of ${share.runs} runs${since} (${percentOf(share)}%)`;

const pointsOf = (points: number): string => {
  if (points === 0) {
    return 'No difference';
  }

  const size = Math.abs(points);

  return `${size} ${size === 1 ? 'point' : 'points'} ${points > 0 ? 'higher' : 'lower'}`;
};

export const bestCaseOf = (upper: number): string => {
  const tenths = Math.floor(upper * 1000);

  if (tenths === 0) {
    return 'No difference';
  }

  return `${(Math.abs(tenths) / 10).toFixed(1)} points ${tenths > 0 ? 'higher' : 'lower'}`;
};

const exampleNoteOf = (run: UsageRun, memoryId: string): string =>
  `${run.accepted ? 'Accepted' : 'Not accepted'}, ${briefedWith(run, memoryId) ? 'briefed with it' : 'read it during the run'}`;

const findingOf = (input: {
  station: UsageStation;
  memory: UsageMemory;
  comparison: Comparison;
}): UsageFinding => {
  const { station, memory, comparison } = input;
  const { window, withIt, without, interval } = comparison;
  const withShare = shareOf(withIt);
  const withoutShare = shareOf(without);
  const counted = (count: number) =>
    `In ${count} of the last ${window.length} runs`;
  const examples = [...withIt]
    .sort(
      (a, b) =>
        Number(a.accepted) - Number(b.accepted) ||
        b.beganAt.getTime() - a.beganAt.getTime() ||
        b.runId.value.localeCompare(a.runId.value),
    )
    .slice(0, MAX_FINDING_EXAMPLES);

  return UsageFinding.found({
    detector: 'ineffective-memory',
    stationId: station.id,
    subject: memory.id,
    summary: `${memory.handle} does not help runs at ${station.name}`,
    proposal: null,
    measure: {
      value: withIt.length,
      threshold: EVIDENCE.runs,
      unit: 'runs reached',
      currency: null,
    },
    runs: withIt.length,
    tasks: tasksOf(withIt),
    from: window[0].beganAt,
    to: window[window.length - 1].beganAt,
    agentFingerprint: null,
    facts: [
      {
        label: 'Memory',
        value: `${memory.handle}: ${firstLineOf(memory.body)}`,
      },
      { label: 'Accepted with it', value: acceptedOf(withShare, '') },
      {
        label: 'Accepted without it',
        value: acceptedOf(withoutShare, ' since it was approved'),
      },
      {
        label: 'Difference',
        value: pointsOf(percentOf(withShare) - percentOf(withoutShare)),
      },
      {
        label: 'At best',
        value: `${bestCaseOf(interval.upper)}, with 95% confidence`,
      },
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
    examples: examples.map((each) => ({
      runId: each.runId,
      taskId: each.taskId,
      beganAt: each.beganAt,
      note: exampleNoteOf(each, memory.id),
      output: null,
    })),
    namedTasks: [],
  });
};

export const ineffectiveMemoryFinding = (input: {
  station: UsageStation;
  memory: UsageMemory;
  runs: readonly UsageRun[];
}): UsageFinding | null => {
  if (!input.memory.active) {
    return null;
  }

  const comparison = comparisonOf(input.memory, lastWindowOf(input.runs));

  return comparison && comparison.interval.upper < MIN_EFFECT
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
