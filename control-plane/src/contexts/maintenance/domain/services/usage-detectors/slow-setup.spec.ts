import { RunDigest } from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  usageMaintenanceBrief,
  usageMaintenanceTitle,
} from '@maintenance/domain/services/maintenance-brief';
import { RUN_DIGEST_RETENTION_MS } from '@maintenance/domain/services/usage-detectors/digest-detection';
import {
  durationOf,
  keepsSetupTimesFor,
  runSetupOf,
  SLOW_SETUP_SETTLE_WITHIN_MS,
  setupTimesReadOf,
  setupTimesReadSince,
  slowSetupFindings,
  slowSetupSettling,
} from '@maintenance/domain/services/usage-detectors/slow-setup';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type { ProseParagraph } from '@maintenance/domain/value-objects/finding-prose';
import type {
  SetupRun,
  SetupTime,
  SetupTimesRead,
} from '@maintenance/domain/value-objects/setup-time';
import {
  comebackMeasureOf,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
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

const RULE = USAGE_DETECTOR_RULES['slow-setup'];

let made = 0;

const timed = (setupS: number, wallS: number): SetupTime => ({
  setupMs: setupS * 1000,
  wallMs: wallS * 1000,
  steps: [
    { name: 'setup', ms: Math.round(setupS * 800) },
    { name: 'prepare', ms: Math.round(setupS * 150) },
    { name: 'restore', ms: Math.round(setupS * 50) },
  ],
});

const run = (
  setup: SetupTime | null,
  at: Date,
  task = `task_${made % 4}`,
): SetupRun => {
  made += 1;
  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(task),
    beganAt: at,
    setup,
  };
};

const hoursAgo = (hours: number): Date =>
  new Date(NOW.getTime() - hours * HOUR_MS);

const runs = (
  count: number,
  setup: (index: number) => SetupTime | null,
  at: (index: number) => Date = (index) => hoursAgo(count - index),
): SetupRun[] =>
  Array.from({ length: count }, (_, index) => run(setup(index), at(index)));

const read = (each: readonly SetupRun[]): SetupTimesRead => ({
  kind: 'read',
  runs: each,
});

const found = (each: readonly SetupRun[], now = NOW) => {
  const detected = slowSetupFindings({
    station: STATION,
    read: read(each),
    now,
  });

  return detected.kind === 'measured' ? detected.findings : null;
};

const onlyFinding = (each: readonly SetupRun[]): UsageFinding | undefined =>
  firstOf(found(each) ?? []);

const slow = (): UsageFinding => {
  const finding = onlyFinding(runs(20, () => timed(120, 200)));

  if (!finding) {
    throw new Error('the station sets up fast');
  }

  return finding;
};

const FIXED_AT = hoursAgo(48);

const settled = (
  after: readonly SetupRun[],
  input: { now?: Date; finding?: UsageFinding; read?: SetupTimesRead } = {},
) =>
  slowSetupSettling({
    station: STATION,
    read: input.read ?? read(after),
    finding: input.finding ?? slow(),
    progress: { runs: 0, tasks: null, waitingFor: 'runs' },
    fixingSince: FIXED_AT,
    now: input.now ?? NOW,
  });

const afterFix = (count: number, setup: (index: number) => SetupTime) =>
  runs(
    count,
    setup,
    (index) => new Date(FIXED_AT.getTime() + (index + 1) * HOUR_MS),
  );

const shownOf = (paragraph: ProseParagraph | null | undefined): string =>
  (paragraph ?? [])
    .map((each) => (each.kind === 'station' ? each.name : each.text))
    .join('');

describe('the slow setup detector', () => {
  it('reads as the median setup time against the limit, with the slowest steps and the setup share', () => {
    const { prose } = slow();

    expect(prose?.headline).toBe(
      'Implementation runs spend more than 50% of their time in setup',
    );
    expect(shownOf(prose?.paragraphs[0])).toBe(
      'Setup takes 2m of a 3m 20s run at Implementation, median over the last 20 runs. The limit is 50% of the run, and 20 of 20 runs reach it.',
    );
    expect(shownOf(prose?.paragraphs[1])).toBe(
      'The slowest setup step is setup at 1m 36s, then prepare at 18s and restore at 6s.',
    );
    expect(prose?.share).toEqual({
      part: 'Setup',
      rest: 'Rest of the run',
      percent: 60,
    });
    expect(shownOf(prose?.proposal)).toBe(
      'Make the setup step faster with a warm image, a cached install or a smaller checkout.',
    );
    expect(prose?.examplesLead).toBe('Slowest runs');
  });

  it('finds a station whose runs spend half or more of their wall time in setup', () => {
    const finding = slow();

    expect(finding.key).toBe('usage:slow-setup:station_build');
    expect(finding.summary).toBe(
      'Implementation runs spend 60% of their time in setup, 2m per run over the last 20 runs',
    );
    expect(finding.measure).toEqual({
      value: 60,
      threshold: 50,
      unit: '% of wall time in setup',
      currency: null,
    });
    expect(finding).toMatchObject({ runs: 20, tasks: 4, subject: null });
    expect(finding.proposal).toBe(
      'Make setup faster with a warm image, a cached install or a smaller checkout',
    );
  });

  it('quotes the median setup time, its share, the wall time and the slowest setup steps', () => {
    expect(slow().facts).toEqual([
      { label: 'Setup time', value: '2m per run, median' },
      {
        label: 'Share of wall time',
        value: '60% per run, median over the last 20 runs',
      },
      { label: 'Wall time', value: '3m 20s per run, median' },
      {
        label: 'Slowest setup steps',
        value: 'setup 1m 36s, prepare 18s, restore 6s',
      },
      {
        label: 'Runs mostly in setup',
        value: '20 of 20 spent 50% or more of their time in setup',
      },
    ]);
  });

  it('shows the 3 runs with the longest setup as examples', () => {
    const quick = runs(20, (index) => timed(100 + index, 150));
    const ranked = onlyFinding(quick);

    expect(ranked?.examples.map((example) => example.note)).toEqual([
      'Setup took 1m 59s of 2m 30s, 79%',
      'Setup took 1m 58s of 2m 30s, 79%',
      'Setup took 1m 57s of 2m 30s, 78%',
    ]);
  });

  it('reports nothing when the median share is just under the threshold', () => {
    expect(found(runs(20, () => timed(99, 200)))).toEqual([]);
    expect(found(runs(20, () => timed(100, 200)))).toHaveLength(1);
  });

  it(`needs ${RULE.evidence.runs} timed runs on ${RULE.evidence.tasks} tasks`, () => {
    expect(found(runs(9, () => timed(150, 200)))).toEqual([]);
    expect(
      found(
        Array.from({ length: 12 }, (_, index) =>
          run(timed(150, 200), hoursAgo(12 - index), `task_${index % 2}`),
        ),
      ),
    ).toEqual([]);
    expect(found(runs(10, () => timed(150, 200)))).toHaveLength(1);
  });

  it('judges only the last 20 timed runs of the last 14 days', () => {
    const old = runs(
      20,
      () => timed(150, 200),
      (index) => new Date(NOW.getTime() - 15 * DAY_MS + index * HOUR_MS),
    );
    const fastBefore = runs(
      20,
      () => timed(10, 200),
      (index) => hoursAgo(100 - index),
    );
    const slowLately = runs(20, () => timed(150, 200));

    expect(found(old)).toEqual([]);
    expect(found([...slowLately, ...fastBefore])).toHaveLength(1);
    expect(found([...fastBefore, ...slowLately.slice(0, 5)])).toEqual([]);
  });

  it('leaves out runs that never reached the agent, and says how many', () => {
    const each = [
      ...runs(20, () => timed(120, 200)),
      ...runs(
        3,
        () => null,
        (index) => hoursAgo(10.5 - index),
      ),
    ];
    const finding = onlyFinding(each);

    expect(finding?.runs).toBe(20);
    expect(finding?.facts).toContainEqual({
      label: 'Runs not timed',
      value:
        '3 of 23 runs never reached the agent or could not be read, left out',
    });
  });

  it('says no setup steps were recorded when the runs name none', () => {
    const finding = onlyFinding(
      runs(20, () => ({ setupMs: 120_000, wallMs: 200_000, steps: [] })),
    );

    expect(finding?.facts).toContainEqual({
      label: 'Slowest setup steps',
      value: 'Not recorded',
    });
  });

  it('measures nothing while the station is cut or not yet digested', () => {
    for (const each of [
      { kind: 'undigested' },
      { kind: 'cut', cap: { most: 10, of: 'runs' } },
    ] as const) {
      expect(
        slowSetupFindings({ station: STATION, read: each, now: NOW }),
      ).toEqual({ kind: 'unmeasured' });
    }
  });

  it('only ever reports a finding past its threshold and evidence minimum, whatever the runs', () => {
    const runOf = fc.record({
      setup: fc.integer({ min: 0, max: 600 }),
      rest: fc.integer({ min: 1, max: 600 }),
      hoursAgo: fc.integer({ min: 0, max: 500 }),
      task: fc.constantFrom('a', 'b', 'c', 'd'),
      timed: fc.boolean(),
    });

    fc.assert(
      fc.property(fc.array(runOf, { maxLength: 60 }), (drawn) => {
        const each = drawn.map((one) =>
          run(
            one.timed ? timed(one.setup, one.setup + one.rest) : null,
            hoursAgo(one.hoursAgo),
            `task_${one.task}`,
          ),
        );
        const findings = found(each) ?? [];

        expect(findings.length).toBeLessThanOrEqual(1);

        for (const finding of findings) {
          expect(finding.runs).toBeGreaterThanOrEqual(RULE.evidence.runs);
          expect(finding.runs).toBeLessThanOrEqual(20);
          expect(finding.tasks).toBeGreaterThanOrEqual(RULE.evidence.tasks);
          expect(finding.measure.value).toBeGreaterThanOrEqual(
            finding.measure.threshold,
          );
          expect(finding.from.getTime()).toBeGreaterThanOrEqual(
            NOW.getTime() - 14 * DAY_MS,
          );
        }

        expect(found([...each].reverse())).toEqual(findings);
      }),
    );
  });

  it('comes back early from a dismissal at 75% in setup, as a share never reaches twice its threshold', () => {
    expect(comebackMeasureOf('slow-setup', 50)).toBe(75);
    expect(comebackMeasureOf('cost-outlier', 0.64)).toBe(1.28);
  });

  it('reads digests from the shape that first kept setup times, and failing tool calls keep reading the older shape', () => {
    expect(USAGE_DETECTOR_RULES['slow-setup'].digestShape).toBe(6);
    expect(USAGE_DETECTOR_RULES['failing-tool-call'].digestShape).toBe(5);
    expect(USAGE_DETECTOR_RULES['slow-setup'].digestShape).toBeLessThanOrEqual(
      DIGEST_SHAPE,
    );
  });

  it('keeps its digests long enough to judge the runs after a fix', () => {
    expect(keepsSetupTimesFor(RUN_DIGEST_RETENTION_MS)).toBe(true);
    expect(SLOW_SETUP_SETTLE_WITHIN_MS).toBeLessThan(RUN_DIGEST_RETENTION_MS);
  });

  it('reads from the earliest fix it settles, or 14 days back', () => {
    expect(setupTimesReadSince(NOW, [])).toEqual(
      new Date(NOW.getTime() - 14 * DAY_MS),
    );
    expect(setupTimesReadSince(NOW, [hoursAgo(20 * 24)])).toEqual(
      hoursAgo(20 * 24),
    );
  });
});

describe('a slow setup pattern after its fix', () => {
  it(`waits for ${RULE.settle.runs} timed runs after the fix, and says how many it has`, () => {
    expect(settled(afterFix(4, () => timed(10, 200)))).toEqual({
      kind: 'waiting',
      progress: { runs: 4, tasks: null, waitingFor: 'runs' },
    });
  });

  it('counts no run that began before the fix', () => {
    const before = runs(
      12,
      () => timed(10, 200),
      (index) => new Date(FIXED_AT.getTime() - (index + 1) * HOUR_MS),
    );

    expect(settled(before)).toMatchObject({
      kind: 'waiting',
      progress: { runs: 0 },
    });
  });

  it(`settles when the first ${RULE.settle.runs} timed runs after the fix are under the threshold`, () => {
    expect(settled(afterFix(10, () => timed(20, 200)))).toEqual({
      kind: 'under',
    });
  });

  it('judges the first 10 runs after the fix, not the latest', () => {
    const fast = afterFix(10, () => timed(20, 200));
    const slowLater = runs(
      10,
      () => timed(180, 200),
      (index) => new Date(FIXED_AT.getTime() + (20 + index) * HOUR_MS),
    );

    expect(settled([...slowLater, ...fast])).toEqual({ kind: 'under' });
  });

  it('opens again with a finding of the runs after the fix when they stay over', () => {
    const settling = settled(afterFix(12, () => timed(150, 200)));

    expect(settling).toMatchObject({
      kind: 'over',
      finding: {
        runs: 10,
        summary:
          'Implementation runs spend 75% of their time in setup, 2m 30s per run over the 10 runs after the fix',
        from: new Date(FIXED_AT.getTime() + HOUR_MS),
      },
    });
  });

  it('waits for another task while every run after the fix is on too few tasks', () => {
    const one = Array.from({ length: 12 }, (_, index) =>
      run(
        timed(10, 200),
        new Date(FIXED_AT.getTime() + (index + 1) * HOUR_MS),
        'task_only',
      ),
    );

    expect(settled(one)).toEqual({
      kind: 'waiting',
      progress: { runs: 10, tasks: null, waitingFor: 'another-task' },
    });
  });

  it('keeps waiting while the station is not yet digested, and gives up once the settle bound passes', () => {
    const later = new Date(FIXED_AT.getTime() + SLOW_SETUP_SETTLE_WITHIN_MS);

    expect(settled([], { read: { kind: 'undigested' } })).toEqual({
      kind: 'waiting',
      progress: { runs: 0, tasks: null, waitingFor: 'runs' },
    });
    expect(settled([], { read: { kind: 'undigested' }, now: later })).toEqual({
      kind: 'incomparable',
    });
    expect(
      settled(
        afterFix(3, () => timed(10, 200)),
        { now: later },
      ),
    ).toEqual({ kind: 'incomparable' });
  });

  it('counts no run after the settle bound', () => {
    const late = runs(
      10,
      () => timed(10, 200),
      (index) =>
        new Date(
          FIXED_AT.getTime() +
            SLOW_SETUP_SETTLE_WITHIN_MS +
            (index + 1) * HOUR_MS,
        ),
    );

    expect(
      settled(late, { now: new Date(late[9].beganAt.getTime() + HOUR_MS) }),
    ).toEqual({ kind: 'incomparable' });
  });

  it('settles or opens again on the same window whatever order the runs come in', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            setup: fc.integer({ min: 0, max: 300 }),
            hour: fc.integer({ min: 1, max: 400 }),
            task: fc.constantFrom('a', 'b', 'c'),
          }),
          { maxLength: 30 },
        ),
        (drawn) => {
          const each = drawn.map((one) =>
            run(
              timed(one.setup, 300),
              new Date(FIXED_AT.getTime() + one.hour * HOUR_MS),
              `task_${one.task}`,
            ),
          );
          const forward = settled(each);

          expect(settled([...each].reverse())).toEqual(forward);
          expect(
            forward.kind === 'over' ? forward.finding.runs : RULE.settle.runs,
          ).toBeGreaterThanOrEqual(RULE.settle.runs);
        },
      ),
    );
  });
});

describe('the setup time of a run', () => {
  const digestOf = (attempt: number, setup: SetupTime | null) =>
    RunDigest.of({
      runId: RunId.of('run_1'),
      attempt,
      workspaceId: WorkspaceId.of('workspace_1'),
      teamId: TeamId.of('team_1'),
      taskId: TaskId.of('task_1'),
      recordedAt: NOW,
      state: 'digested',
      shape: 6,
      failures: [],
      droppedKinds: 0,
      setup,
      earlyReads: null,
      loops: [],
      droppedLoopKinds: 0,
      wastedLookups: null,
      digestedAt: NOW,
    });

  it('adds up the setup and wall time of every timed attempt, and keeps the longest of each step', () => {
    expect(
      runSetupOf([
        digestOf(1, {
          setupMs: 60_000,
          wallMs: 90_000,
          steps: [{ name: 'setup', ms: 50_000 }],
        }),
        digestOf(2, null),
        digestOf(3, {
          setupMs: 30_000,
          wallMs: 200_000,
          steps: [
            { name: 'setup', ms: 20_000 },
            { name: 'restore', ms: 9_000 },
          ],
        }),
      ]),
    ).toEqual({
      setupMs: 90_000,
      wallMs: 290_000,
      steps: [
        { name: 'setup', ms: 50_000 },
        { name: 'restore', ms: 9_000 },
      ],
    });
  });

  it('has no setup time when no attempt reached the agent', () => {
    expect(runSetupOf([digestOf(1, null)])).toBeNull();
    expect(runSetupOf([])).toBeNull();
  });

  it('writes durations in seconds, minutes and hours', () => {
    expect(
      [400, 42_000, 60_000, 130_400, 3_600_000, 3_900_000].map(durationOf),
    ).toEqual(['0s', '42s', '1m', '2m 10s', '1h', '1h 5m']);
  });
});

describe('the setup times read from the run digests', () => {
  const SETUP: SetupTime = {
    setupMs: 60_000,
    wallMs: 90_000,
    steps: [{ name: 'setup', ms: 50_000 }],
  };
  const runOf = (id: string, beganAt: Date, shape: number) => ({
    runId: RunId.of(id),
    taskId: TaskId.of(`task_${id}`),
    beganAt,
    agentFingerprint: null,
    attempts: [1],
    digests: [
      RunDigest.of({
        runId: RunId.of(id),
        attempt: 1,
        workspaceId: WorkspaceId.of('workspace_1'),
        teamId: TeamId.of('team_1'),
        taskId: TaskId.of(`task_${id}`),
        recordedAt: beganAt,
        state: 'digested',
        shape,
        failures: [],
        droppedKinds: 0,
        setup: shape >= 6 ? SETUP : null,
        earlyReads:
          shape >= 8
            ? {
                reads: [],
                droppedReads: 0,
                changed: true,
                calls: 0,
                cost: null,
              }
            : null,
        loops: [],
        droppedLoopKinds: 0,
        wastedLookups: shape >= 9 ? { pairs: [], droppedPairs: 0 } : null,
        digestedAt: beganAt,
      }),
    ],
  });
  const since = new Date(NOW.getTime() - 14 * DAY_MS);

  it('keeps only the runs from its own start, with the setup time of each', () => {
    expect(
      setupTimesReadOf(
        {
          runs: [
            runOf('run_old', new Date(since.getTime() - DAY_MS), 5),
            runOf('run_new', NOW, DIGEST_SHAPE),
          ],
          cut: null,
        },
        since,
      ),
    ).toEqual({
      kind: 'read',
      runs: [
        {
          runId: RunId.of('run_new'),
          taskId: TaskId.of('task_run_new'),
          beganAt: NOW,
          setup: SETUP,
        },
      ],
    });
  });

  it('reads a run whose digest is older than the setup shape as not yet digested', () => {
    expect(
      setupTimesReadOf({ runs: [runOf('run_1', NOW, 5)], cut: null }, since),
    ).toEqual({ kind: 'undigested' });
  });

  it('is cut only when its own start is older than the runs the read holds in full', () => {
    const cap = { most: 2_000, of: 'runs' } as const;
    const read = {
      runs: [runOf('run_1', NOW, DIGEST_SHAPE)],
      cut: { cap, completeSince: new Date(NOW.getTime() - DAY_MS) },
    };

    expect(setupTimesReadOf(read, since)).toEqual({ kind: 'cut', cap });
    expect(setupTimesReadOf(read, new Date(NOW.getTime() - DAY_MS)).kind).toBe(
      'read',
    );
  });
});

describe('the task filed for slow setup', () => {
  it('asks for faster setup and carries the setup times of the runs', () => {
    const finding = slow();
    const brief = usageMaintenanceBrief('slow-setup', finding, null, null);

    expect(usageMaintenanceTitle('slow-setup', finding)).toBe(
      `Make setup faster: ${finding.summary}`,
    );
    expect(brief).toContain(
      '- Slowest setup steps: setup 1m 36s, prepare 18s, restore 6s',
    );
    expect(brief).toContain(
      '- Share of wall time: 60% per run, median over the last 20 runs',
    );
    expect(brief).toContain('Setup took 2m of 3m 20s, 60%');
    expect(brief).toContain(
      'The pattern settles when those runs spend less than 50% of their time in setup',
    );
  });
});
