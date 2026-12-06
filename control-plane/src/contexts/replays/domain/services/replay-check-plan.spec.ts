import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import {
  checkReplaysOf,
  checkShortfallOf,
  replayCheckPlanOf,
} from '@replays/domain/services/replay-check-plan';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { ReusedReplays } from '@replays/domain/value-objects/reused-replays.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const RUNS = ['run_1', 'run_2', 'run_3'].map((each) => RunId.of(each));

const usd = (amount: number) => Money.of(amount, 'USD');

describe('what a check about to start would replay (R7-5)', () => {
  it('replays every run of its set, and the live config on them, when it reuses no search replay', () => {
    expect(checkReplaysOf({ setRuns: RUNS, reused: null, repeats: 1 })).toEqual(
      { tasks: 3, baselineRepeats: 3 },
    );
  });

  it('replays only the runs no reused replay covers, against the reused baseline', () => {
    const reused = partial<ReusedReplays>({
      covers: (run: RunId) => run.value === 'run_1',
    });

    expect(checkReplaysOf({ setRuns: RUNS, reused, repeats: 2 })).toEqual({
      tasks: 2,
      baselineRepeats: null,
    });
  });
});

describe('a check whose ceiling cannot pay for the gain test (R7-5)', () => {
  it('needs the price of 5 paired tasks, with headroom, over the change and its baseline', () => {
    // 5 tasks × (1 + 3) runs × $0.25 × 1.5
    expect(
      checkShortfallOf({
        ceiling: usd(2),
        perRun: usd(0.25),
        tasks: 30,
        repeats: 1,
        baselineRepeats: 3,
      }),
    ).toEqual(usd(7.5));
  });

  it('needs exactly $3.00 at a price whose float product reads a hair over, and is short of nothing at that ceiling (R9)', () => {
    // 5 tasks × (1 + 1) runs × $0.20 × 1.5; in floating point 0.2 × 1.5 × 10 × 100 rounds up to 301 cents.
    const plan = {
      tasks: 30,
      repeats: 1,
      baselineRepeats: 1,
      perRun: usd(0.2),
    };

    expect(checkShortfallOf({ ...plan, ceiling: usd(2.99) })).toEqual(usd(3));
    expect(checkShortfallOf({ ...plan, ceiling: usd(3) })).toBeNull();
    expect(
      checkShortfallOf({ ...plan, perRun: usd(0.200001), ceiling: usd(3) }),
    ).toEqual(usd(3.01));
  });

  it('is short of nothing within its ceiling, or before any run of the live config was priced', () => {
    const plan = { tasks: 30, repeats: 1, baselineRepeats: 3 };

    expect(
      checkShortfallOf({ ...plan, ceiling: usd(8), perRun: usd(0.1) }),
    ).toBeNull();
    expect(
      checkShortfallOf({ ...plan, ceiling: usd(2), perRun: null }),
    ).toBeNull();
  });
});

describe('what a running replay check plans to replay (R7-5)', () => {
  const ENTRIES = ['1', '2', '3'].map((n) => ({
    runId: RunId.of(`run_${n}`),
    taskId: TaskId.of(`task_${n}`),
  }));
  const aim = PatternAim.of({
    code: '{"mode":"failing-tool-call","failure":"f"}',
    shows: 'The run calls bash, and the call fails',
    gate: 'yes',
    tasks: [TaskId.of('task_1'), TaskId.of('task_3')],
    runs: [],
  });
  const checkOf = (change: Partial<ReplayCheck>) =>
    partial<ReplayCheck>({
      runSubsetIn: () => null,
      needsOwnBaseline: true,
      aim: null,
      repeats: 1,
      baselineRepeats: 3,
      threshold: partial<ReplayThreshold>({ ceiling: usd(8) }),
      ...change,
    });

  it('replays every task of the set, and its own baseline, within the line’s ceiling for both', () => {
    expect(replayCheckPlanOf(checkOf({}), ENTRIES)).toEqual({
      tasks: 3,
      patternTasks: 0,
      repeats: 1,
      baselineRepeats: 3,
      ceiling: usd(8),
    });
  });

  it('counts the tasks of the pattern its pull request fixes', () => {
    expect(replayCheckPlanOf(checkOf({ aim }), ENTRIES).patternTasks).toBe(2);
  });

  it('replays only the tasks no reused search replay covers, with no baseline of its own', () => {
    const plan = replayCheckPlanOf(
      checkOf({
        aim,
        needsOwnBaseline: false,
        runSubsetIn: () => [RunId.of('run_3')],
      }),
      ENTRIES,
    );

    expect(plan).toMatchObject({
      tasks: 1,
      patternTasks: 1,
      baselineRepeats: null,
      ceiling: usd(8),
    });
  });
});
