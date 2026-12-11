import {
  type EarlyRead,
  earlyReadKeyOf,
  type EarlyReads,
  RunDigest,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { RUN_DIGEST_RETENTION_MS } from '@maintenance/domain/services/usage-detectors/digest-detection';
import {
  earlyReadsReadOf,
  earlyReadsReadSince,
  keepsEarlyReadsFor,
  REDISCOVERY_RECENT_WITHIN_MS,
  REDISCOVERY_SETTLE_PERCENT,
  REDISCOVERY_SETTLE_WITHIN_MS,
  REDISCOVERY_SHARE_PERCENT,
  REDISCOVERY_WINDOW_RUNS,
  rediscoveryFindings,
  rediscoverySettling,
  runEarlyReadsOf,
} from '@maintenance/domain/services/usage-detectors/rediscovery';
import {
  DIGEST_PART_SHAPES,
  DIGEST_SHAPE,
} from '@maintenance/domain/value-objects/digest-shape';
import type {
  EarlyReadsRead,
  RunEarlyReads,
} from '@maintenance/domain/value-objects/early-reads-run';
import type { ProseParagraph } from '@maintenance/domain/value-objects/finding-prose';
import {
  comebackMeasureOf,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-30T12:00:00.000Z');

const HOUR_MS = 60 * 60 * 1000;

const DAY_MS = 24 * HOUR_MS;

const STATION = { id: StationId.of('station_build'), name: 'Implementation' };

const RULE = USAGE_DETECTOR_RULES.rediscovery;

const ROUTES: EarlyRead = {
  kind: 'read',
  tool: 'Read',
  target: 'repo/src/routes.ts',
  calls: 1,
  firstStep: 3,
};

const SCHEMA: EarlyRead = {
  kind: 'read',
  tool: 'Read',
  target: 'repo/src/schema.ts',
  calls: 2,
  firstStep: 3,
};

const GREP: EarlyRead = {
  kind: 'search',
  tool: 'Grep',
  target: 'createRoute',
  calls: 1,
  firstStep: 3,
};

let made = 0;

const run = (
  reads: readonly EarlyRead[] | null,
  at: Date,
  task = `task_${made % 4}`,
): RunEarlyReads => {
  made += 1;
  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(task),
    beganAt: at,
    early: reads && {
      reads,
      calls: 12,
      cost: { amount: 0.25, currency: 'USD' },
      changed: true,
      droppedReads: 0,
    },
  };
};

const hoursAgo = (hours: number): Date =>
  new Date(NOW.getTime() - hours * HOUR_MS);

const hoursAfter = (from: Date, hours: number): Date =>
  new Date(from.getTime() + hours * HOUR_MS);

const runs = (
  count: number,
  reads: (index: number) => readonly EarlyRead[] | null,
  at: (index: number) => Date = (index) => hoursAgo(count - index),
): RunEarlyReads[] =>
  Array.from({ length: count }, (_, index) => run(reads(index), at(index)));

const read = (each: readonly RunEarlyReads[]): EarlyReadsRead => ({
  kind: 'read',
  runs: each,
});

const findingsOf = (
  each: readonly RunEarlyReads[],
): readonly UsageFinding[] => {
  const found = rediscoveryFindings({
    station: STATION,
    read: read(each),
    now: NOW,
  });

  return found.kind === 'measured' ? found.findings : [];
};

const repeating = (share: number, of = REDISCOVERY_WINDOW_RUNS) =>
  runs(of, (index) => (index < share ? [ROUTES] : [GREP]));

const shownOf = (paragraph: ProseParagraph | undefined): string =>
  (paragraph ?? [])
    .map((each) => (each.kind === 'station' ? each.name : each.text))
    .join('');

describe('the rediscovery detector', () => {
  it('reads as the reads the runs repeat before their first change, against the limit', () => {
    const [{ prose }] = findingsOf(
      runs(30, (index) =>
        index < 24 ? [ROUTES, SCHEMA, GREP] : index < 27 ? [SCHEMA] : [],
      ),
    );

    expect(prose?.headline).toBe(
      'Implementation runs read the same things before they change anything',
    );
    expect(shownOf(prose?.paragraphs[0])).toBe(
      'Runs at Implementation read repo/src/schema.ts, repo/src/routes.ts and Grep "createRoute" before their first change. The most repeated read is in 90% of the last 30 runs, and 27 of 30 runs make one or more of these reads. The limit is 60% of the runs on 3 tasks.',
    );
    expect(shownOf(prose?.paragraphs[1])).toBe(
      'Before their first change, these runs make 12 calls, median. That costs $0.25 per run, median.',
    );
    expect(shownOf(prose?.proposal ?? undefined)).toBe(
      'Add what these reads find to the team memory, so that the runs know where to start. Check the draft before you approve it.',
    );
    expect([prose?.share, prose?.examplesLead]).toEqual([
      null,
      'Runs that read them first',
    ]);
  });

  it('names files in the headline and the proposal when every repeated read is a file', () => {
    const [{ prose }] = findingsOf(
      runs(30, (index) => (index < 24 ? [ROUTES, SCHEMA] : [])),
    );

    expect([prose?.headline, shownOf(prose?.proposal ?? undefined)]).toEqual([
      'Implementation runs read the same files before they change anything',
      'Add what these files hold to the team memory, so that the runs know where to start. Check the draft before you approve it.',
    ]);
  });

  it('names its numbers as constants, and routes the pattern to a memory', () => {
    expect(REDISCOVERY_WINDOW_RUNS).toBe(30);
    expect(REDISCOVERY_SHARE_PERCENT).toBe(60);
    expect(REDISCOVERY_SETTLE_PERCENT).toBe(50);
    expect(RULE).toMatchObject({
      type: 'memory',
      subject: 'none',
      evidence: { runs: 10, tasks: 3 },
      settle: { kind: 'runs', runs: 10 },
      digestShape: DIGEST_PART_SHAPES.shellLookups,
    });
    expect(RULE.digestShape).toBeLessThanOrEqual(DIGEST_SHAPE);
    expect(comebackMeasureOf('rediscovery', REDISCOVERY_SHARE_PERCENT)).toBe(
      90,
    );
    expect(keepsEarlyReadsFor(RUN_DIGEST_RETENTION_MS)).toBe(true);
    expect(keepsEarlyReadsFor(REDISCOVERY_SETTLE_WITHIN_MS - 1)).toBe(false);
  });

  it('finds the same read before the first change in 60% or more of the last 30 runs, and not in fewer', () => {
    expect(findingsOf(repeating(18))).toHaveLength(1);
    expect(findingsOf(repeating(17))).toEqual([]);
  });

  it('judges only the last 30 runs in the last 14 days', () => {
    const older = runs(
      10,
      () => [ROUTES],
      (index) => hoursAgo(200 + index),
    );
    const stale = runs(
      30,
      () => [SCHEMA],
      (index) =>
        new Date(
          NOW.getTime() - REDISCOVERY_RECENT_WITHIN_MS - (index + 1) * HOUR_MS,
        ),
    );

    expect(findingsOf([...older, ...repeating(17)])).toEqual([]);
    expect(findingsOf([...stale, ...runs(30, () => [])])).toEqual([]);
  });

  it('needs at least 10 runs read on 3 tasks', () => {
    expect(findingsOf(runs(9, () => [ROUTES]))).toEqual([]);
    expect(
      findingsOf(
        Array.from({ length: 12 }, (_, index) =>
          run([ROUTES], hoursAgo(12 - index), `task_${index % 2}`),
        ),
      ),
    ).toEqual([]);
    expect(findingsOf(runs(10, () => [ROUTES]))).toHaveLength(1);
  });

  it('leaves out runs it could not read, and says how many', () => {
    const [finding] = findingsOf([
      ...runs(
        4,
        () => null,
        (index) => hoursAgo(index + 0.5),
      ),
      ...runs(20, () => [ROUTES]),
    ]);

    expect(finding.runs).toBe(20);
    expect(finding.facts).toContainEqual({
      label: 'Runs not read',
      value: '4 of 24 runs could not be read, left out',
    });
  });

  it('gives the reads, the share of runs, the calls and the cost before the first change, with a template summary', () => {
    const [finding] = findingsOf(
      runs(30, (index) =>
        index < 24 ? [ROUTES, SCHEMA, GREP] : index < 27 ? [SCHEMA] : [],
      ),
    );

    expect(finding).toMatchObject({
      detector: 'rediscovery',
      subject: null,
      summary:
        'Implementation runs read repo/src/schema.ts and 2 more before their first change in 90% of the last 30 runs',
      measure: { value: 90, threshold: 60, unit: '% of runs', currency: null },
      runs: 30,
      tasks: 4,
    });
    expect(finding.facts).toEqual([
      {
        label: 'Read before the first change',
        value:
          'repo/src/schema.ts in 27 of 30 runs, repo/src/routes.ts in 24 of 30 runs and Grep "createRoute" in 24 of 30 runs',
      },
      {
        label: 'Runs that repeat them',
        value:
          '27 of the last 30 runs make one or more of these reads before they change anything',
      },
      { label: 'Calls before the first change', value: '12 per run, median' },
      {
        label: 'Cost before the first change',
        value: '$0.25 per run, median over 27 runs',
      },
    ]);
  });

  it('says how many runs read more than it keeps, so the shares are a lower bound', () => {
    const all = runs(20, () => [ROUTES]);
    const [finding] = findingsOf(
      all.map((each, index) =>
        index < 4 && each.early
          ? { ...each, early: { ...each.early, droppedReads: 2 } }
          : each,
      ),
    );

    expect(finding.facts).toContainEqual({
      label: 'Runs with more reads than were kept',
      value:
        '4 of the last 20 runs read more than 30 things before their first change. Only their first 30 count, so the shares can be higher',
    });
    expect(findingsOf(runs(20, () => [ROUTES]))[0]?.facts).not.toContainEqual(
      expect.objectContaining({ label: 'Runs with more reads than were kept' }),
    );
  });

  it('shows up to 3 example runs of different tasks, latest first', () => {
    const [finding] = findingsOf(runs(12, () => [ROUTES, SCHEMA, GREP]));

    expect(finding.examples).toHaveLength(3);
    expect(
      new Set(finding.examples.map((each) => each.taskId.value)).size,
    ).toBe(3);
    expect(finding.examples[0]).toMatchObject({
      runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
      note: 'Read repo/src/routes.ts, repo/src/schema.ts and Grep "createRoute" in 12 calls and $0.25 before its first change',
    });
  });

  it('cites in each example the steps where that run first made the repeated reads, and none of its other reads', () => {
    const own = (step: number): readonly EarlyRead[] => [
      { ...ROUTES, firstStep: step },
      { ...SCHEMA, firstStep: step + 7 },
      { ...ROUTES, target: 'repo/src/once.ts', firstStep: 1 },
      { ...GREP, firstStep: step },
    ];
    const [finding] = findingsOf(
      runs(12, (index) =>
        index === 11 ? own(1_000_020) : [ROUTES, SCHEMA, GREP],
      ),
    );

    expect(finding.examples[0]?.steps).toEqual([1_000_020, 1_000_027]);
  });

  it('leaves out the runs that change nothing, so a station that only reads finds nothing', () => {
    const readOnly = runs(30, () => [ROUTES]).map((each) =>
      each.early ? { ...each, early: { ...each.early, changed: false } } : each,
    );

    expect(findingsOf(readOnly)).toEqual([]);
    expect(findingsOf([...readOnly, ...runs(12, () => [GREP])])).toMatchObject([
      { measure: { value: 100 }, runs: 12 },
    ]);
  });

  it('finds a read only when the runs of 3 or more tasks make it', () => {
    const onOneTask = Array.from({ length: 20 }, (_, index) =>
      run([SCHEMA], hoursAgo(40 - index), 'task_busy'),
    );
    const others = Array.from({ length: 10 }, (_, index) =>
      run([ROUTES], hoursAgo(15 - index), `task_${index % 2}`),
    );

    expect(findingsOf([...onOneTask, ...others])).toEqual([]);
  });

  it('names the reads it found as the targets it measured, and cites at most 20 steps of an example', () => {
    const many = Array.from({ length: 25 }, (_, n) => ({
      ...ROUTES,
      target: `repo/src/file-${n}.ts`,
      firstStep: n + 1,
    }));
    const [finding] = findingsOf(runs(12, () => many));

    expect(finding.targets).toHaveLength(25);
    expect(finding.targets).toContain(earlyReadKeyOf(many[0]));
    expect(finding.examples[0]?.steps).toEqual(
      Array.from({ length: 20 }, (_, n) => n + 1),
    );
  });

  it('names at most 30 of the reads it found, the most repeated first, however many attempts the runs made', () => {
    const many = Array.from({ length: 45 }, (_, n) => ({
      ...ROUTES,
      target: `repo/src/file-${n}.ts`,
      firstStep: n + 1,
    }));
    const [finding] = findingsOf(runs(12, () => many));

    expect(finding.targets).toHaveLength(30);
  });

  it('finds nothing when the digests are cut or not yet built', () => {
    for (const each of [
      { kind: 'undigested' } as const,
      { kind: 'cut', cap: { most: 2_000, of: 'runs' } } as const,
    ]) {
      expect(
        rediscoveryFindings({ station: STATION, read: each, now: NOW }),
      ).toEqual({ kind: 'unmeasured' });
    }
  });

  it('finds nothing when the repeated read is on only 2 tasks, though the window has 3', () => {
    const drawn = [
      [[], 'task_a'],
      [[GREP], 'task_b'],
      [[GREP], 'task_c'],
      [[GREP], 'task_c'],
      [[], 'task_a'],
      [[GREP], 'task_c'],
      [[GREP], 'task_b'],
      [[], 'task_a'],
      [[], 'task_a'],
      [[GREP], 'task_b'],
    ] as const;

    expect(
      findingsOf(
        drawn.map(([reads, task], index) =>
          run([...reads], hoursAgo(10 - index), task),
        ),
      ),
    ).toEqual([]);
  });

  it('finds a pattern exactly when one read is in 60% or more of a window of 10 or more runs, and the runs with that read are on 3 or more tasks, whatever the order of the runs', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            reads: fc.option(fc.subarray([ROUTES, SCHEMA, GREP])),
            task: fc.constantFrom('task_a', 'task_b', 'task_c', 'task_d'),
            hours: fc.integer({ min: 1, max: 300 }),
          }),
          { maxLength: 45 },
        ),
        (drawn) => {
          const each = drawn.map((one, index) =>
            run(one.reads, hoursAgo(one.hours + index / 100), one.task),
          );
          const recent = [...each]
            .filter((one) => one.early !== null)
            .sort((a, b) => a.beganAt.getTime() - b.beganAt.getTime())
            .slice(-REDISCOVERY_WINDOW_RUNS);
          const repeated = [ROUTES, SCHEMA, GREP].some((one) => {
            const withRead = recent.filter((r) =>
              r.early?.reads.some((x) => x.target === one.target),
            );

            return (
              (withRead.length / recent.length) * 100 >=
                REDISCOVERY_SHARE_PERCENT &&
              new Set(withRead.map((r) => r.taskId.value)).size >=
                RULE.evidence.tasks
            );
          });
          const expected = recent.length >= RULE.evidence.runs && repeated;

          expect(findingsOf(each).length).toBe(expected ? 1 : 0);
          expect(findingsOf([...each].reverse())).toEqual(findingsOf(each));
        },
      ),
    );
  });
});

describe('the early reads of a run', () => {
  const digestOf = (attempt: number, earlyReads: EarlyReads | null) =>
    RunDigest.of({
      runId: RunId.of('run_1'),
      attempt,
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      taskId: TaskId.of('task_1'),
      recordedAt: NOW,
      state: earlyReads ? 'digested' : 'unreadable',
      shape: DIGEST_SHAPE,
      failures: [],
      droppedKinds: 0,
      loops: [],
      droppedLoopKinds: 0,
      setup: null,
      earlyReads,
      wastedLookups: earlyReads ? { pairs: [], droppedPairs: 0 } : null,
      digestedAt: NOW,
    });

  it('adds up the reads, calls, dropped reads and cost of the attempts up to the first that changes something, and knows no cost when one of them has none', () => {
    const kept: EarlyRead[] = Array.from({ length: 30 }, (_, n) => ({
      kind: 'read',
      tool: 'Read',
      target: `repo/src/file-${n}.ts`,
      calls: 1,
      firstStep: n,
    }));

    expect(
      runEarlyReadsOf([
        digestOf(2, {
          reads: kept,
          droppedReads: 2,
          changed: true,
          calls: 40,
          cost: null,
        }),
        digestOf(1, {
          reads: [ROUTES, GREP],
          droppedReads: 0,
          changed: false,
          calls: 4,
          cost: { amount: 0.1, currency: 'USD' },
        }),
        digestOf(3, {
          reads: kept,
          droppedReads: 5,
          changed: false,
          calls: 50,
          cost: { amount: 0.5, currency: 'USD' },
        }),
      ]),
    ).toEqual({
      reads: [ROUTES, GREP, ...kept],
      calls: 44,
      cost: null,
      changed: true,
      droppedReads: 2,
    });
    expect(runEarlyReadsOf([digestOf(1, null)])).toBeNull();
  });

  it('adds nothing of an attempt after the attempt that changed something', () => {
    expect(
      runEarlyReadsOf([
        digestOf(1, {
          reads: [ROUTES],
          droppedReads: 0,
          changed: true,
          calls: 2,
          cost: { amount: 0.1, currency: 'USD' },
        }),
        digestOf(2, {
          reads: [SCHEMA],
          droppedReads: 0,
          changed: false,
          calls: 9,
          cost: { amount: 0.4, currency: 'USD' },
        }),
      ]),
    ).toEqual({
      reads: [ROUTES],
      calls: 2,
      cost: { amount: 0.1, currency: 'USD' },
      changed: true,
      droppedReads: 0,
    });
  });

  it('reads a run only once every attempt has a digest of the shape with early reads', () => {
    const recorded = (shape: number) => ({
      runs: [
        {
          runId: RunId.of('run_1'),
          taskId: TaskId.of('task_1'),
          beganAt: NOW,
          agentFingerprint: null,
          attempts: [1],
          digests: [
            RunDigest.of({
              ...digestOf(1, null),
              state: 'digested',
              shape,
              earlyReads:
                shape >= DIGEST_PART_SHAPES.earlyReads
                  ? {
                      reads: [],
                      droppedReads: 0,
                      changed: true,
                      calls: 0,
                      cost: null,
                    }
                  : null,
              wastedLookups:
                shape >= DIGEST_PART_SHAPES.wastedLookups
                  ? { pairs: [], droppedPairs: 0 }
                  : null,
            }),
          ],
        },
      ],
      cut: null,
    });
    const since = hoursAgo(24);

    expect(earlyReadsReadOf(recorded(DIGEST_PART_SHAPES.loops), since)).toEqual(
      {
        kind: 'undigested',
      },
    );
    expect(earlyReadsReadOf(recorded(DIGEST_SHAPE), since)).toMatchObject({
      kind: 'read',
      runs: [{ early: { reads: [], calls: 0, cost: null } }],
    });
  });

  it('reads back to the oldest fix it settles, or 14 days', () => {
    expect(earlyReadsReadSince(NOW, [])).toEqual(
      new Date(NOW.getTime() - REDISCOVERY_RECENT_WITHIN_MS),
    );
    expect(earlyReadsReadSince(NOW, [hoursAgo(30 * 24)])).toEqual(
      hoursAgo(30 * 24),
    );
  });
});

describe('settling a rediscovery pattern', () => {
  const FIXING_SINCE = new Date(NOW.getTime() - 20 * DAY_MS);
  const IN_PLACE = hoursAfter(FIXING_SINCE, 48);
  const [FINDING] = findingsOf(runs(12, () => [ROUTES]));
  const PROGRESS = { runs: 0, tasks: null, waitingFor: 'time' } as const;

  const settle = (
    each: readonly RunEarlyReads[],
    change: { inPlaceSince?: Date | null; now?: Date } = {},
  ) =>
    rediscoverySettling({
      station: STATION,
      targets: FINDING.targets,
      read: read(each),
      progress: PROGRESS,
      fixingSince: FIXING_SINCE,
      inPlaceSince:
        change.inPlaceSince === undefined ? IN_PLACE : change.inPlaceSince,
      now: change.now ?? NOW,
    });

  const afterMemory = (count: number, reads: (index: number) => EarlyRead[]) =>
    runs(count, reads, (index) => hoursAfter(IN_PLACE, index + 1));

  it('waits while the memory is not in place, and gives up 28 days after filing', () => {
    expect(
      settle(
        afterMemory(12, () => []),
        { inPlaceSince: null },
      ),
    ).toEqual({
      kind: 'waiting',
      progress: PROGRESS,
    });
    expect(
      settle([], {
        inPlaceSince: null,
        now: new Date(FIXING_SINCE.getTime() + REDISCOVERY_SETTLE_WITHIN_MS),
      }),
    ).toEqual({ kind: 'incomparable' });
  });

  it('gives up when the memory becomes active only after 28 days from filing', () => {
    const late = new Date(
      FIXING_SINCE.getTime() + REDISCOVERY_SETTLE_WITHIN_MS + HOUR_MS,
    );

    expect(
      settle(
        runs(
          10,
          () => [],
          (index) => hoursAfter(late, index + 1),
        ),
        { inPlaceSince: late, now: hoursAfter(late, 20) },
      ),
    ).toEqual({ kind: 'incomparable' });
  });

  it('counts the runs for 28 days after the memory became active, not after filing, and then gives up', () => {
    const late = new Date(FIXING_SINCE.getTime() + 27 * DAY_MS);
    const after = runs(
      10,
      (index) => (index < 4 ? [ROUTES] : []),
      (index) => new Date(late.getTime() + (index + 1) * 2 * DAY_MS),
    );

    expect(
      settle(after, {
        inPlaceSince: late,
        now: new Date(late.getTime() + 21 * DAY_MS),
      }),
    ).toEqual({ kind: 'under' });
    expect(
      settle(after.slice(0, 3), {
        inPlaceSince: late,
        now: new Date(late.getTime() + REDISCOVERY_SETTLE_WITHIN_MS),
      }),
    ).toEqual({ kind: 'incomparable' });
  });

  it('resolves when fewer than half of the first 10 runs after the memory repeat a read', () => {
    expect(
      settle(afterMemory(10, (index) => (index < 4 ? [ROUTES] : []))),
    ).toEqual({ kind: 'under' });
  });

  it('opens again when half or more of them repeat a read, with a finding of those runs only', () => {
    const settling = settle([
      ...runs(
        5,
        () => [ROUTES],
        (index) => hoursAfter(FIXING_SINCE, index + 1),
      ),
      ...afterMemory(10, (index) => (index < 5 ? [ROUTES] : [])),
    ]);

    expect(settling).toMatchObject({
      kind: 'over',
      finding: {
        runs: 10,
        measure: { value: 50, threshold: REDISCOVERY_SETTLE_PERCENT },
        summary:
          'Implementation runs read repo/src/routes.ts before their first change in 50% of the 10 runs after the memory',
      },
    });
    expect(
      settling.kind === 'over' &&
        settling.finding.from.getTime() > IN_PLACE.getTime(),
    ).toBe(true);
    expect(FINDING.key).toBe(
      settling.kind === 'over' ? settling.finding.key : null,
    );
  });

  it('settles on the reads the pattern found, not on another read the runs share', () => {
    expect(
      settle(afterMemory(10, (index) => (index < 7 ? [SCHEMA] : [ROUTES]))),
    ).toEqual({ kind: 'under' });
  });

  it('counts the runs after the memory while it waits, and waits for another task at 10 runs of too few tasks', () => {
    expect(settle(afterMemory(4, () => []))).toEqual({
      kind: 'waiting',
      progress: { runs: 4, tasks: null, waitingFor: 'runs' },
    });
    expect(
      settle(
        Array.from({ length: 11 }, (_, index) =>
          run([], hoursAfter(IN_PLACE, index + 1), `task_${index % 2}`),
        ),
      ),
    ).toEqual({
      kind: 'waiting',
      progress: { runs: 10, tasks: null, waitingFor: 'another-task' },
    });
  });
});
