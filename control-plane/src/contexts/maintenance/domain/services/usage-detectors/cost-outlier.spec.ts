import {
  COST_OUTLIER_RECENT_WITHIN_MS,
  costOutlierFinding,
  costOutlierSettling,
} from '@maintenance/domain/services/usage-detectors/cost-outlier';
import { settleScopeOf } from '@maintenance/domain/services/usage-detectors/usage-detection';
import type { ProseParagraph } from '@maintenance/domain/value-objects/finding-prose';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageRun } from '@maintenance/domain/value-objects/usage-run';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const HOUR_MS = 60 * 60 * 1000;

const STATION = { id: StationId.of('station_build'), name: 'Implementation' };

let made = 0;

const run = (
  cost: number,
  hoursAgo: number,
  change: Partial<UsageRun> = {},
): UsageRun => {
  made += 1;
  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(`task_${made % 4}`),
    beganAt: new Date(NOW.getTime() - hoursAgo * HOUR_MS),
    succeeded: true,
    cost: { amount: cost, currency: 'USD' },
    tokens: {
      input: 12_000,
      output: 800,
      cacheRead: 40_000,
      cacheWrite: 2_000,
    },
    context: null,
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    agentFingerprint: 'config_old',
    skills: [],
    skillsRead: [],
    tools: [],
    toolsUsed: [],
    memories: { briefed: [], duringRun: [] },
    ...change,
  };
};

const baseline = (count = 30, cost = 0.32): UsageRun[] =>
  Array.from({ length: count }, (_, index) => run(cost, 400 - index));

const recent = (count: number, cost: number): UsageRun[] =>
  Array.from({ length: count }, (_, index) => run(cost, count - index));

const found = (runs: readonly UsageRun[], now = NOW) =>
  costOutlierFinding({ station: STATION, runs, baselineRuns: 30, now });

const outlier = (): UsageFinding => {
  const finding = found([...baseline(), ...recent(10, 0.84)]);

  if (!finding) {
    throw new Error('the station costs its baseline');
  }

  return finding;
};

const shownOf = (paragraph: ProseParagraph | null | undefined): string =>
  (paragraph ?? [])
    .map((each) => (each.kind === 'station' ? each.name : each.text))
    .join('');

describe('the cost outlier detector', () => {
  it('reads as the cost per successful run against its baseline and the limit, with the usage behind it', () => {
    const { prose } = outlier();

    expect(prose?.headline).toBe(
      'Implementation runs cost 2.6 times their baseline',
    );
    expect(shownOf(prose?.paragraphs[0])).toBe(
      'A successful run at Implementation costs $0.84 over the last 10 runs. The baseline is $0.32 over the 30 runs before, and the limit is $0.64, 2 times the baseline. 10 of 10 runs succeeded.',
    );
    expect(shownOf(prose?.paragraphs[1])).toBe(
      'On average a run uses 40k cache read, 2k cache write, 12k input and 800 output tokens. Most runs use claude-sonnet-4-5 at medium effort.',
    );
    expect([prose?.share, prose?.proposal, prose?.examplesLead]).toEqual([
      null,
      null,
      'Most expensive runs, one a task',
    ]);
  });

  it('says one successful run succeeded', () => {
    const runs = recent(10, 0.1).map((each, index) => ({
      ...each,
      succeeded: index === 0,
    }));

    expect(
      shownOf(found([...baseline(), ...runs])?.prose?.paragraphs[0]),
    ).toMatch(/ 1 of 10 runs succeeded\.$/u);
  });

  it('reads as the whole cost when no run succeeded', () => {
    const refused = recent(10, 0.1).map((each) => ({
      ...each,
      succeeded: false,
    }));
    const prose = found([...baseline(), ...refused])?.prose;

    expect(prose?.headline).toBe(
      'Implementation runs cost 2 times their baseline or more and none succeeded',
    );
    expect(shownOf(prose?.paragraphs[0])).toBe(
      'Runs at Implementation cost $1.00 in all over the last 10 runs, and none of them succeeded. The baseline is $0.32 over the 30 runs before, and the limit is $0.64, 2 times the baseline.',
    );
  });

  it('finds a station whose cost per successful run is twice its own baseline', () => {
    const finding = outlier();

    expect(finding.key).toBe('usage:cost-outlier:station_build');
    expect(finding.summary).toBe(
      'Implementation costs $0.84 per successful run, 2.6× its baseline of $0.32',
    );
    expect(finding.measure).toEqual({
      value: 0.84,
      threshold: 0.64,
      unit: 'USD per successful run',
      currency: 'USD',
    });
    expect(finding).toMatchObject({
      runs: 10,
      tasks: 4,
      agentFingerprint: 'config_old',
    });
  });

  describe('at a station whose runs hand on, after its agent setup changed (R11-P3-24)', () => {
    const setup =
      (agentFingerprint: string) =>
      (each: UsageRun): UsageRun => ({ ...each, agentFingerprint });
    const plant = () => [
      ...Array.from({ length: 56 }, (_, index) => run(0.166, 300 - index)).map(
        setup('config_haiku'),
      ),
      ...Array.from({ length: 34 }, (_, index) => run(0.499, 40 - index)).map(
        setup('config_opus'),
      ),
    ];

    it('measures its cost against the runs before the setup changed, so a cost that tripled 34 runs ago still shows', () => {
      const finding = costOutlierFinding({
        station: STATION,
        runs: plant(),
        baselineRuns: 30,
        now: NOW,
      });

      expect(finding?.summary).toBe(
        'Implementation costs $0.50 per successful run, 3.0× its baseline of $0.17',
      );
      expect(finding?.facts).toContainEqual({
        label: 'Baseline',
        value: '$0.17 over the 30 runs before its agent setup changed',
      });
    });

    it('still finds a cost that rose on the runs just before, when too few runs predate the setup', () => {
      const runs = [
        ...Array.from({ length: 5 }, (_, index) => run(0.32, 300 - index)).map(
          setup('config_haiku'),
        ),
        ...baseline(30, 0.32).map(setup('config_opus')),
        ...recent(10, 0.84).map(setup('config_opus')),
      ];

      expect(found(runs)?.summary).toBe(
        'Implementation costs $0.84 per successful run, 2.6× its baseline of $0.32',
      );
    });

    it('finds a cost that tripled on a setup cheaper than the one before it', () => {
      const runs = [
        ...baseline(30, 0.9).map(setup('config_haiku')),
        ...Array.from({ length: 30 }, (_, index) => run(0.1, 100 - index)).map(
          setup('config_opus'),
        ),
        ...recent(10, 0.3).map(setup('config_opus')),
      ];

      expect(found(runs)?.measure).toMatchObject({
        value: 0.3,
        threshold: 0.2,
      });
    });

    it('reads a run with no known setup as no change of setup', () => {
      const unknown = plant().map((each, index) =>
        index === 60 ? { ...each, agentFingerprint: null } : each,
      );

      expect(found(unknown)?.summary).toBe(
        'Implementation costs $0.50 per successful run, 3.0× its baseline of $0.17',
      );
    });

    it('reads a recent run with no known setup as no other setup', () => {
      const unknown = plant().map((each, index, all) =>
        index === all.length - 1 ? { ...each, agentFingerprint: null } : each,
      );

      expect(found(unknown)?.summary).toBe(
        'Implementation costs $0.50 per successful run, 3.0× its baseline of $0.17',
      );
    });

    it('measures against the runs just before while the setup has not changed', () => {
      expect(
        costOutlierFinding({
          station: STATION,
          runs: plant().map(setup('config_haiku')),
          baselineRuns: 30,
          now: NOW,
        }),
      ).toBeNull();
    });
  });

  it('withdraws, with no verdict, a finding measured per accepted run before handed-on runs counted', () => {
    const finding = outlier();
    const stored = UsageFinding.of({
      ...finding,
      measure: { ...finding.measure, unit: 'USD per accepted run' },
    });

    expect(
      costOutlierSettling({
        station: STATION,
        afterFix: recent(10, 0.3),
        finding: stored,
        scope: { onAnyConfig: true, otherThan: null, notOn: null, after: NOW },
      }),
    ).toEqual({ kind: 'incomparable' });
  });

  it('names the agent config most of its recent runs ran on', () => {
    const on = (agentFingerprint: string | null) => (each: UsageRun) => ({
      ...each,
      agentFingerprint,
    });
    const runs = [
      ...baseline(),
      ...recent(6, 0.84).map(on('config_most')),
      ...recent(3, 0.84).map(on(null)),
      run(0.84, 0, { agentFingerprint: 'config_newest' }),
    ];

    expect(found(runs)?.agentFingerprint).toBe('config_most');
  });

  it('names no agent config when no recent run has one', () => {
    const runs = [
      ...baseline(),
      ...recent(10, 0.84).map((each) => ({ ...each, agentFingerprint: null })),
    ];

    expect(found(runs)?.agentFingerprint).toBeNull();
  });

  it('writes a cost in a currency it cannot format as the amount and the code', () => {
    const inCredits = (each: UsageRun): UsageRun => ({
      ...each,
      cost: each.cost && { amount: each.cost.amount, currency: 'credits' },
    });
    const finding = found([...baseline(), ...recent(10, 1.4)].map(inCredits));

    expect(finding?.summary).toBe(
      'Implementation costs 1.40 credits per successful run, 4.4× its baseline of 0.32 credits',
    );
  });

  it('quotes the token split, model, effort and the runs that cost most', () => {
    const costly = run(3.1, 2, { model: 'claude-opus-4-5', effort: 'high' });
    const finding = found([...baseline(), ...recent(9, 0.84), costly]);

    expect(finding?.facts).toEqual([
      {
        label: 'Cost per successful run',
        value: '$1.07 over the last 10 runs',
      },
      { label: 'Baseline', value: '$0.32 over the 30 runs before' },
      { label: 'Successful runs', value: '10 of 10' },
      { label: 'Input tokens', value: '12k per run' },
      { label: 'Output tokens', value: '800 per run' },
      { label: 'Cache read tokens', value: '40k per run' },
      { label: 'Cache write tokens', value: '2k per run' },
      { label: 'Model', value: 'claude-sonnet-4-5, claude-opus-4-5' },
      { label: 'Effort', value: 'medium, high' },
    ]);
    expect(finding?.examples).toHaveLength(3);
    expect(finding?.examples[0]).toEqual({
      runId: costly.runId,
      taskId: costly.taskId,
      beganAt: costly.beganAt,
      note: '$3.10, succeeded',
      output: null,
      steps: [],
    });
  });

  it('quotes the costliest run of each task, so the pattern names three of its tasks when two runs of one task cost most (R11-P3-36)', () => {
    const sentBack = TaskId.of('task_sent_back');
    const twice = [
      run(2, 3, { taskId: sentBack }),
      run(2, 2, { taskId: sentBack }),
    ];
    const finding = found([...baseline(), ...recent(8, 0.84), ...twice]);

    expect(finding?.examples.map((each) => each.taskId.value)).toEqual([
      sentBack.value,
      expect.any(String),
      expect.any(String),
    ]);
    expect(
      new Set(finding?.examples.map((each) => each.taskId.value)).size,
    ).toBe(3);
    expect(finding?.examples[0]?.runId).toEqual(twice[0]?.runId);
  });

  it('reports nothing just under twice the baseline', () => {
    expect(found([...baseline(), ...recent(10, 0.639)])).toBeNull();
  });

  it('needs 5 recent runs on more than one task', () => {
    expect(found([...baseline(), ...recent(4, 2)])).toBeNull();

    const oneTask = recent(10, 2).map((each) => ({
      ...each,
      taskId: TaskId.of('task_only'),
    }));

    expect(found([...baseline(), ...oneTask])).toBeNull();
  });

  it('needs a baseline of its own to compare with', () => {
    expect(found([...baseline(9), ...recent(10, 2)])).toBeNull();
  });

  it('measures a window with no successful run by its whole cost, as one successful run', () => {
    const refused = recent(10, 0.1).map((each) => ({
      ...each,
      succeeded: false,
    }));
    const finding = found([...baseline(), ...refused]);

    expect(finding?.measure.value).toBe(1);
    expect(finding?.summary).toBe(
      'Implementation costs $1.00 over 10 runs with none succeeding, 3.1× its baseline of $0.32 per successful run',
    );
    expect(finding?.facts).toContainEqual({
      label: 'Cost with no successful run',
      value: '$1.00 over the last 10 runs, none of them succeeded',
    });
  });

  it('finds nothing when no baseline run succeeded, as there is no cost per successful run to compare with', () => {
    const refused = baseline(30, 0.001).map((each) => ({
      ...each,
      succeeded: false,
    }));

    expect(found([...refused, ...recent(10, 2)])).toBeNull();
    expect(
      found([
        ...refused,
        ...recent(10, 0.1).map((each) => ({ ...each, succeeded: false })),
      ]),
    ).toBeNull();
  });

  it('measures a baseline with one successful run by its whole cost', () => {
    const before = baseline(30, 0.01).map((each, index) => ({
      ...each,
      succeeded: index === 0,
    }));
    const finding = found([...before, ...recent(10, 0.84)]);

    expect(finding?.summary).toBe(
      'Implementation costs $0.84 per successful run, 2.8× its baseline of $0.30',
    );
  });

  it('counts only runs from the last 14 days as recent', () => {
    const later = new Date(NOW.getTime() + COST_OUTLIER_RECENT_WITHIN_MS);

    expect(found([...baseline(), ...recent(10, 2)], later)).toBeNull();
  });

  it('leaves out runs without a price', () => {
    const unpriced = recent(10, 2).map((each) => ({ ...each, cost: null }));

    expect(found([...baseline(), ...unpriced])).toBeNull();
  });

  it('only ever reports a finding past its threshold and evidence minimum, whatever the order of runs', () => {
    const runOf = fc.record({
      cost: fc.constantFrom(0.1, 0.3, 0.9, 2.5),
      hoursAgo: fc.integer({ min: 0, max: 900 }),
      task: fc.constantFrom('a', 'b', 'c'),
      succeeded: fc.boolean(),
    });

    fc.assert(
      fc.property(
        fc.array(runOf, { minLength: 0, maxLength: 60 }),
        (described) => {
          const runs = described.map((each, index) => ({
            ...run(each.cost, each.hoursAgo, { succeeded: each.succeeded }),
            runId: RunId.of(`run_${String(index).padStart(3, '0')}`),
            taskId: TaskId.of(`task_${each.task}`),
          }));
          const finding = found(runs);
          const again = found([...runs].reverse());

          return finding === null
            ? again === null
            : again !== null &&
                again.equals(finding) &&
                finding.measure.value >= finding.measure.threshold &&
                finding.runs >= 5 &&
                finding.tasks >= 2;
        },
      ),
    );
  });
});

describe('settling a cost outlier after its fix', () => {
  const FIXED = new Date(NOW.getTime() - 24 * HOUR_MS);

  const scopeOf = (finding: UsageFinding, now = NOW) =>
    settleScopeOf({
      window: USAGE_DETECTOR_RULES['cost-outlier'].settle,
      finding,
      fixingSince: FIXED,
      now,
      configChange: null,
    });

  const settled = (afterFix: readonly UsageRun[], scope = scopeOf(outlier())) =>
    costOutlierSettling({
      station: STATION,
      afterFix,
      finding: outlier(),
      scope,
    });

  const onNewConfig = (count: number, cost: number): UsageRun[] =>
    recent(count, cost).map((each) => ({
      ...each,
      agentFingerprint: 'config_new',
    }));

  const onOneTask = (runs: readonly UsageRun[]): UsageRun[] =>
    runs.map((each) => ({ ...each, taskId: TaskId.of('task_only') }));

  it('waits for 10 runs on a new config after the fix, and says how many it has', () => {
    expect(settled(onNewConfig(9, 0.1))).toEqual({
      kind: 'waiting',
      progress: { runs: 9, tasks: null, waitingFor: 'runs-on-new-config' },
    });
  });

  it('counts no run still on the config the pattern was found on, nor a run of an unknown config', () => {
    const old = recent(10, 0.1);
    const unknown = recent(10, 0.1).map((each) => ({
      ...each,
      agentFingerprint: null,
    }));

    expect(settled([...old, ...unknown])).toEqual({
      kind: 'waiting',
      progress: { runs: 0, tasks: null, waitingFor: 'runs-on-new-config' },
    });
    expect(settled([...old, ...onNewConfig(10, 0.1)])).toEqual({
      kind: 'under',
    });
  });

  it('counts the runs of any config once the fix is older than the bound', () => {
    const scope = scopeOf(
      outlier(),
      new Date(FIXED.getTime() + 14 * 24 * HOUR_MS),
    );

    expect(scope).toEqual({
      onAnyConfig: true,
      otherThan: null,
      notOn: null,
      after: FIXED,
    });
    expect(
      scopeOf(outlier(), new Date(FIXED.getTime() + 13 * 24 * HOUR_MS)),
    ).toEqual({
      onAnyConfig: false,
      otherThan: 'config_old',
      notOn: null,
      after: FIXED,
    });
    expect(settled(recent(10, 0.1), scope)).toEqual({ kind: 'under' });
    expect(settled(recent(9, 0.1), scope)).toEqual({
      kind: 'waiting',
      progress: { runs: 9, tasks: null, waitingFor: 'runs' },
    });
    expect(settled(recent(10, 0.9), scope).kind).toBe('over');
  });

  it('waits for the bound when the finding names no config', () => {
    const finding = UsageFinding.of({ ...outlier(), agentFingerprint: null });

    expect(scopeOf(finding)).toBeNull();
    expect(
      costOutlierSettling({
        station: STATION,
        afterFix: onNewConfig(10, 0.1),
        finding,
        scope: null,
      }),
    ).toEqual({
      kind: 'waiting',
      progress: { runs: 0, tasks: null, waitingFor: 'time' },
    });
  });

  it('counts no unpriced run toward the window', () => {
    const unpriced = onNewConfig(5, 0.1).map((each) => ({
      ...each,
      cost: null,
    }));

    expect(settled([...unpriced, ...onNewConfig(9, 0.1)])).toEqual({
      kind: 'waiting',
      progress: { runs: 9, tasks: null, waitingFor: 'runs-on-new-config' },
    });
  });

  it('settles when the first 10 runs on the new config are back under the threshold', () => {
    expect(settled(onNewConfig(10, 0.63))).toEqual({ kind: 'under' });
  });

  it('judges the first 10 runs on the new config, not the latest 10', () => {
    const first = onNewConfig(10, 0.63).map((each) => ({
      ...each,
      beganAt: new Date(each.beganAt.getTime() - 100 * HOUR_MS),
    }));

    expect(settled([...first, ...onNewConfig(10, 5)])).toEqual({
      kind: 'under',
    });
  });

  it('opens again with a new finding when the runs on the new config stay over', () => {
    const settling = settled(onNewConfig(10, 0.9));

    expect(settling.kind).toBe('over');
    expect(settling.kind === 'over' && settling.finding.summary).toBe(
      'Implementation costs $0.90 per successful run, 2.8× its baseline of $0.32',
    );
  });

  it('keeps the threshold it was found with when it opens again', () => {
    const found = outlier();
    const finding = UsageFinding.of({
      ...found,
      measure: { ...found.measure, threshold: 0.3333335 },
    });
    const settling = costOutlierSettling({
      station: STATION,
      afterFix: onNewConfig(10, 0.9),
      finding,
      scope: scopeOf(finding),
    });

    expect(settling.kind === 'over' && settling.finding.measure.threshold).toBe(
      0.3333335,
    );
  });

  it('waits for runs on another task while every run after the fix is on one task', () => {
    const one = onOneTask(onNewConfig(12, 0.9));

    const another = {
      kind: 'waiting',
      progress: { runs: 10, tasks: null, waitingFor: 'another-task' },
    };

    expect(settled(one)).toEqual(another);
    expect(settled(onOneTask(onNewConfig(12, 0.1)))).toEqual(another);
  });

  it('grows the window until it spans more than one task, and judges that', () => {
    const other = run(0.9, 0, {
      agentFingerprint: 'config_new',
      taskId: TaskId.of('task_other'),
    });
    const settling = settled([...onOneTask(onNewConfig(12, 0.9)), other]);

    expect(settling.kind).toBe('over');
    expect(settling.kind === 'over' && settling.finding).toMatchObject({
      runs: 13,
      tasks: 2,
    });
  });

  it('opens again with a finding of the whole cost when no run after the fix succeeded', () => {
    const refused = onNewConfig(10, 0.1).map((each) => ({
      ...each,
      succeeded: false,
    }));
    const settling = settled(refused);

    expect(settling.kind).toBe('over');
    expect(settling.kind === 'over' && settling.finding.measure).toEqual({
      value: 1,
      threshold: 0.64,
      unit: 'USD per successful run',
      currency: 'USD',
    });
    expect(settling.kind === 'over' && settling.finding.summary).toBe(
      'Implementation costs $1.00 over 10 runs with none succeeding, 3.1× its baseline of $0.32 per successful run',
    );
    expect(settling.kind === 'over' && settling.finding.facts).toContainEqual({
      label: 'Cost with no successful run',
      value: '$1.00 over the 10 runs after the fix, none of them succeeded',
    });
  });

  it('settles a window with no successful run whose whole cost is under the threshold', () => {
    const refused = onNewConfig(10, 0.05).map((each) => ({
      ...each,
      succeeded: false,
    }));

    expect(settled(refused)).toEqual({ kind: 'under' });
  });

  it('cannot compare runs priced in another currency with its baseline', () => {
    const euros = onNewConfig(10, 0.1).map((each) => ({
      ...each,
      cost: { amount: 0.1, currency: 'EUR' },
    }));

    expect(settled(euros)).toEqual({ kind: 'incomparable' });
  });
});
