import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  type RunDigest,
  runDigestKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import type {
  DigestedRun,
  ReadRun,
  RecordedRun,
  RecordedRunsRead,
  UsageDigestRead,
} from '@maintenance/domain/value-objects/digest-read';
import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';
import {
  DIGEST_DETECTORS,
  type DigestDetector,
  settlesAt,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_NAMED_TASKS,
  type NamedTask,
  type UsageFact,
  type UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageStation } from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import { firstOf } from '@shared-kernel/domain/item-at';

export const DAY_MS = 24 * 60 * 60 * 1000;

const DIGEST_WITHIN_MS = 14 * DAY_MS;

const DIGEST_DAYS = Math.round(DIGEST_WITHIN_MS / DAY_MS);

export const RUN_DIGEST_RETENTION_MS = 30 * DAY_MS;

export const keepsDigestsFor = (retentionMs: number): boolean =>
  retentionMs >= DIGEST_WITHIN_MS &&
  DIGEST_DETECTORS.every(
    (each) => retentionMs >= USAGE_DETECTOR_RULES[each].settle.withinMs,
  );

export const DIGEST_READ = { runs: 2_000 };

const MAX_TASK_NAME = 80;

export const DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

export const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, most - 2)} …` : text;

export const knownCostOf = (
  costs: readonly (SpentCost | null)[],
): { readonly cost: SpentCost; readonly runs: number } | null => {
  const known = costs.flatMap((each) => (each ? [each] : []));
  const currencies = new Set(known.map((each) => each.currency));
  const currency = firstOf([...currencies]);

  return currencies.size !== 1 || currency === undefined
    ? null
    : {
        cost: {
          amount: known.reduce((sum, each) => sum + each.amount, 0),
          currency,
        },
        runs: known.length,
      };
};

export const medianOf = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
};

const inStartOrder = <Item extends DigestedRun>(
  items: readonly Item[],
): Item[] =>
  [...items].sort(
    (a, b) =>
      a.beganAt.getTime() - b.beganAt.getTime() ||
      a.runId.value.localeCompare(b.runId.value),
  );

export const tasksOf = (items: readonly DigestedRun[]): string[] => [
  ...new Set(items.map((each) => each.taskId.value)),
];

export const latestTasksOf = <Item extends DigestedRun>(
  items: readonly Item[],
): Item[] => {
  const seen = new Set<string>();

  return [...items].reverse().filter((each) => {
    if (seen.has(each.taskId.value)) {
      return false;
    }

    seen.add(each.taskId.value);
    return true;
  });
};

export const namedTasksOf = (
  items: readonly DigestedRun[],
  names: ReadonlyMap<string, string>,
): NamedTask[] =>
  latestTasksOf(items)
    .slice(0, MAX_NAMED_TASKS)
    .flatMap((each) => {
      const name = names.get(each.taskId.value);

      return name === undefined || name.trim().length === 0
        ? []
        : [{ taskId: each.taskId, name: cut(name.trim(), MAX_TASK_NAME) }];
    });

export interface ReadCounts {
  readonly attempts: number;
  readonly unread: number;
}

export const unreadFactOf = (
  counts: ReadCounts,
  countedAs: string,
): UsageFact[] =>
  counts.unread === 0
    ? []
    : [
        {
          label: 'Attempts not read',
          value: `${counts.unread} of ${counts.attempts} run attempts could not be read, counted as ${countedAs}`,
        },
      ];

export const windowOf = (afterFix: boolean): string =>
  afterFix ? 'since the fix' : `in ${DIGEST_DAYS} days`;

type DigestFindings =
  | { readonly kind: 'measured'; readonly findings: readonly UsageFinding[] }
  | { readonly kind: 'unmeasured' }
  | { readonly kind: 'unread'; readonly counts: ReadCounts };

export interface DigestFindingInput<Item> {
  readonly station: UsageStation;
  readonly items: readonly Item[];
  readonly names: ReadonlyMap<string, string>;
  readonly afterFix: boolean;
  readonly counts: ReadCounts;
}

interface SettleInput {
  readonly subject: string | null;
  readonly fixingSince: Date;
}

type ItemsOf<Item> = (
  run: DigestedRun,
  digests: readonly RunDigest[],
) => readonly Item[];

const currentDigestsOf = (
  run: RecordedRun,
  shape: number,
): readonly RunDigest[] | null => {
  const digests = run.digests.filter((each) => each.shape >= shape);
  const keys = new Set(digests.map((each) => each.key));

  return run.attempts.every((attempt) =>
    keys.has(runDigestKeyOf(run.runId, attempt)),
  )
    ? digests
    : null;
};

const usageDigestReadOf = <Item>(
  read: RecordedRunsRead,
  input: {
    readonly since: Date;
    readonly shape: number;
    readonly itemsOf: ItemsOf<Item>;
  },
): UsageDigestRead<Item> => {
  if (read.kind === 'cut') {
    return read;
  }

  const runs: { run: RecordedRun; digests: readonly RunDigest[] }[] = [];

  for (const run of read.runs.filter(
    (each) => each.beganAt.getTime() >= input.since.getTime(),
  )) {
    const digests = currentDigestsOf(run, input.shape);

    if (digests === null) {
      return { kind: 'undigested' };
    }

    runs.push({ run, digests });
  }

  return {
    kind: 'read',
    runs: runs.map(({ run, digests }) => ({
      beganAt: run.beganAt,
      attempts: digests.length,
      unread: digests.filter((each) => each.state !== 'digested').length,
    })),
    items: runs.flatMap(({ run, digests }) => input.itemsOf(run, digests)),
  };
};

export interface DigestDetection<Item> {
  readonly detector: DigestDetector;
  readonly readSince: (now: Date, fixingSince: readonly Date[]) => Date;
  readonly readOf: (
    read: RecordedRunsRead,
    since: Date,
  ) => UsageDigestRead<Item>;
  readonly tasksToName: (input: {
    read: UsageDigestRead<Item>;
    now: Date;
    settling: readonly SettleInput[];
  }) => string[];
  readonly findings: (input: {
    station: UsageStation;
    read: UsageDigestRead<Item>;
    names: ReadonlyMap<string, string>;
    now: Date;
  }) => DigestFindings;
  readonly settling: (input: {
    station: UsageStation;
    read: UsageDigestRead<Item>;
    names: ReadonlyMap<string, string>;
    finding: UsageFinding;
    progress: UsageSettlingProgress;
    fixingSince: Date;
    now: Date;
  }) => UsageSettling;
}

interface JudgedWindow {
  readonly includes: (beganAt: Date) => boolean;
}

const detectionWindowOf = (now: Date): JudgedWindow => ({
  includes: (beganAt) =>
    beganAt.getTime() >= now.getTime() - DIGEST_WITHIN_MS &&
    beganAt.getTime() <= now.getTime(),
});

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

export const digestDetection = <Item extends DigestedRun>(input: {
  readonly detector: DigestDetector;
  readonly subjectOf: (item: Item) => string;
  readonly findingOf: (finding: DigestFindingInput<Item>) => UsageFinding;
  readonly itemsOf: ItemsOf<Item>;
}): DigestDetection<Item> => {
  const rule = USAGE_DETECTOR_RULES[input.detector];
  const { subjectOf, findingOf, itemsOf } = input;

  const afterFixWindowOf = (fixingSince: Date): JudgedWindow => {
    const bound = settlesAt(rule.settle, fixingSince).getTime();

    return {
      includes: (beganAt) =>
        beganAt.getTime() > fixingSince.getTime() && beganAt.getTime() <= bound,
    };
  };

  const isMostlyUnread = (counts: ReadCounts): boolean =>
    counts.unread > counts.attempts * rule.evidence.mostUnread;

  const meetsEvidence = (items: readonly Item[]): boolean =>
    items.length >= rule.evidence.runs &&
    tasksOf(items).length >= rule.evidence.tasks;

  const bySubject = (items: readonly Item[]): Map<string, Item[]> => {
    const groups = new Map<string, Item[]>();

    for (const each of items) {
      const subject = subjectOf(each);
      groups.set(subject, [...(groups.get(subject) ?? []), each]);
    }

    return groups;
  };

  const foundGroups = (items: readonly Item[], now: Date): Item[][] => {
    const window = detectionWindowOf(now);

    return [...bySubject(items.filter((each) => window.includes(each.beganAt)))]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, group]) => inStartOrder(group))
      .filter(meetsEvidence);
  };

  const afterFixOf = (items: readonly Item[], settle: SettleInput): Item[] => {
    const window = afterFixWindowOf(settle.fixingSince);

    return inStartOrder(
      items.filter(
        (each) =>
          subjectOf(each) === settle.subject && window.includes(each.beganAt),
      ),
    );
  };

  return {
    detector: input.detector,
    readSince: (now, fixingSince) =>
      new Date(
        Math.min(
          now.getTime() - DIGEST_WITHIN_MS,
          ...fixingSince.map((each) => each.getTime()),
        ),
      ),
    readOf: (read, since) =>
      usageDigestReadOf(read, { since, shape: rule.digestShape, itemsOf }),
    tasksToName: ({ read, now, settling }) => {
      if (read.kind !== 'read') {
        return [];
      }

      const groups = [
        ...(isMostlyUnread(countsIn(read.runs, detectionWindowOf(now)))
          ? []
          : foundGroups(read.items, now)),
        ...settling
          .filter(
            (each) =>
              !isMostlyUnread(
                countsIn(read.runs, afterFixWindowOf(each.fixingSince)),
              ),
          )
          .map((each) => afterFixOf(read.items, each))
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
    },
    findings: ({ station, read, names, now }) => {
      if (read.kind !== 'read') {
        return { kind: 'unmeasured' };
      }

      const counts = countsIn(read.runs, detectionWindowOf(now));

      return isMostlyUnread(counts)
        ? { kind: 'unread', counts }
        : {
            kind: 'measured',
            findings: foundGroups(read.items, now).map((items) =>
              findingOf({ station, items, names, afterFix: false, counts }),
            ),
          };
    },
    settling: ({
      station,
      read,
      names,
      finding,
      progress,
      fixingSince,
      now,
    }) => {
      const over =
        now.getTime() >= settlesAt(rule.settle, fixingSince).getTime();
      const unjudged: UsageSettling = over
        ? { kind: 'incomparable' }
        : { kind: 'waiting', progress };

      if (read.kind !== 'read') {
        return unjudged;
      }

      const counts = countsIn(read.runs, afterFixWindowOf(fixingSince));

      if (isMostlyUnread(counts)) {
        return unjudged;
      }

      const counted = afterFixOf(read.items, {
        subject: finding.subject,
        fixingSince,
      });

      if (meetsEvidence(counted)) {
        return {
          kind: 'over',
          finding: findingOf({
            station,
            items: counted,
            names,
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
    },
  };
};
