import {
  baselineRunsOf,
  causeOfOlderOutcome,
  type MeasuredRun,
  measureOutcomesOf,
  OUTCOME_WINDOW_RUNS,
} from '@insights/domain/services/change-outcome-verdicts';
import type { RunSize } from '@insights/domain/services/run-size';
import type { ChangeMeasure } from '@insights/domain/value-objects/change-measure';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

interface Shape {
  readonly followUps?: number;
  readonly sentBack?: boolean;
  readonly amount?: number | null;
  readonly currency?: string;
  readonly size?: RunSize | null;
  readonly asked?: boolean;
  readonly runTimeMs?: number;
}

let made = 0;

const run = (shape: Shape = {}): MeasuredRun => {
  made += 1;
  const sentBack = shape.sentBack ?? false;
  const amount = shape.amount === undefined ? 1 : shape.amount;

  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    beganAt: new Date(Date.UTC(2026, 10, 1) + made * 60_000),
    size: shape.size === undefined ? 'small' : shape.size,
    followUps: shape.followUps ?? 0,
    sentBackOrHeld: sentBack,
    succeeded: !sentBack,
    cost:
      amount === null ? null : { amount, currency: shape.currency ?? 'USD' },
    asked: shape.asked ?? false,
    runTimeMs: shape.runTimeMs ?? 20_000,
  };
};

const runs = (count: number, shape: (at: number) => Shape): MeasuredRun[] =>
  Array.from({ length: count }, (_, at) => run(shape(at)));

const outcomeOf = (
  measure: ChangeMeasure,
  before: readonly MeasuredRun[],
  after: readonly MeasuredRun[],
) => {
  const found = measureOutcomesOf(before, after, 'outcome_1').find(
    (each) => each.measure === measure,
  );

  if (!found) {
    throw new Error(`no ${measure}`);
  }

  return found;
};

const verdictsOf = (
  before: readonly MeasuredRun[],
  after: readonly MeasuredRun[],
) =>
  Object.fromEntries(
    measureOutcomesOf(before, after, 'outcome_1').map((each) => [
      each.measure,
      each.verdict,
    ]),
  );

describe('measureOutcomesOf', () => {
  it('gives one verdict for each measure, in the order of the measures', () => {
    const outcomes = measureOutcomesOf(
      runs(20, () => ({})),
      runs(10, () => ({})),
      'outcome_1',
    );

    expect(outcomes.map((each) => each.measure)).toEqual([
      'follow-ups-per-run',
      'sent-back-or-held-rate',
      'cost-per-successful-run',
      'asked-a-person-rate',
      'run-time',
    ]);
  });

  it('reads better when every measure falls clearly after the change', () => {
    const before = runs(30, (at) => ({
      followUps: 2,
      sentBack: at % 2 === 0,
      amount: 1,
    }));
    const after = runs(10, () => ({ followUps: 0, amount: 1 }));

    expect(verdictsOf(before, after)).toEqual({
      'follow-ups-per-run': 'better',
      'sent-back-or-held-rate': 'better',
      'cost-per-successful-run': 'better',
      'asked-a-person-rate': 'no-clear-difference',
      'run-time': 'no-clear-difference',
    });
    expect(outcomeOf('cost-per-successful-run', before, after)).toMatchObject({
      before: 2,
      after: 1,
      currency: 'USD',
      runsBefore: 30,
      runsAfter: 10,
    });
  });

  it('reads worse when every measure rises clearly after the change', () => {
    const before = runs(30, () => ({ followUps: 0, amount: 1 }));
    const after = runs(10, (at) => ({
      followUps: 3,
      sentBack: at % 2 === 0,
      amount: 2,
    }));

    expect(verdictsOf(before, after)).toEqual({
      'follow-ups-per-run': 'worse',
      'sent-back-or-held-rate': 'worse',
      'cost-per-successful-run': 'worse',
      'asked-a-person-rate': 'no-clear-difference',
      'run-time': 'no-clear-difference',
    });
  });

  it('reads no clear difference where the interval of the difference spans none', () => {
    const before = runs(30, (at) => ({
      followUps: at % 2,
      sentBack: at % 3 === 0,
    }));
    const after = runs(10, (at) => ({
      followUps: (at + 1) % 2,
      sentBack: at % 3 === 1,
    }));
    const followUps = outcomeOf('follow-ups-per-run', before, after);

    expect(verdictsOf(before, after)).toEqual({
      'follow-ups-per-run': 'no-clear-difference',
      'sent-back-or-held-rate': 'no-clear-difference',
      'cost-per-successful-run': 'no-clear-difference',
      'asked-a-person-rate': 'no-clear-difference',
      'run-time': 'no-clear-difference',
    });
    expect(followUps.difference?.low).toBeLessThan(0);
    expect(followUps.difference?.high).toBeGreaterThan(0);
  });

  it('reads worse when runs start to ask a person and take longer, though no follow-up and no send-back says so', () => {
    const before = runs(30, (at) => ({
      asked: at === 0,
      runTimeMs: 18_000 + (at % 5) * 1_000,
    }));
    const after = runs(10, (at) => ({
      asked: at !== 0,
      runTimeMs: 250_000 + (at % 3) * 10_000,
    }));

    expect(verdictsOf(before, after)).toEqual({
      'follow-ups-per-run': 'no-clear-difference',
      'sent-back-or-held-rate': 'no-clear-difference',
      'cost-per-successful-run': 'no-clear-difference',
      'asked-a-person-rate': 'worse',
      'run-time': 'worse',
    });
    expect(outcomeOf('asked-a-person-rate', before, after)).toMatchObject({
      before: 1 / 30,
      after: 0.9,
      runsBefore: 30,
      runsAfter: 10,
    });
    expect(outcomeOf('run-time', before, after).after).toBeCloseTo(259_000);
  });

  it('reads better when fewer runs ask a person and runs take less time', () => {
    const before = runs(30, () => ({ asked: true, runTimeMs: 300_000 }));
    const after = runs(10, () => ({ asked: false, runTimeMs: 30_000 }));

    expect(verdictsOf(before, after)).toMatchObject({
      'asked-a-person-rate': 'better',
      'run-time': 'better',
    });
  });

  it('reads no worse run time from one run that stalls for days among runs as quick as before', () => {
    const before = runs(30, (at) => ({ runTimeMs: 18_000 + (at % 5) * 1_000 }));
    const after = runs(10, (at) => ({
      runTimeMs: at === 4 ? 3 * 24 * 3_600_000 : 18_000 + (at % 5) * 1_000,
    }));

    expect(outcomeOf('run-time', before, after).verdict).toBe(
      'no-clear-difference',
    );
  });

  it('brackets the difference with its bootstrap interval, the same each time it is read', () => {
    const before = runs(30, (at) => ({ followUps: at % 3 }));
    const after = runs(10, (at) => ({ followUps: 2 + (at % 2) }));
    const once = outcomeOf('follow-ups-per-run', before, after);

    expect(once.difference?.estimate).toBeCloseTo(2.5 - 1);
    expect(once.difference?.low).toBeLessThanOrEqual(1.5);
    expect(once.difference?.high).toBeGreaterThanOrEqual(1.5);
    expect(outcomeOf('follow-ups-per-run', before, after)).toEqual(once);
  });

  it(`compares nothing below ${OUTCOME_WINDOW_RUNS} runs on either side, gives no verdict, and still shows both values`, () => {
    const before = runs(OUTCOME_WINDOW_RUNS - 1, () => ({ followUps: 0 }));
    const after = runs(10, () => ({ followUps: 5 }));
    const outcome = outcomeOf('follow-ups-per-run', before, after);

    expect(outcome).toMatchObject({
      before: 0,
      after: 5,
      difference: null,
      verdict: null,
      uncompared: 'few-runs-before',
      runsBefore: OUTCOME_WINDOW_RUNS - 1,
    });
    expect(
      outcomeOf(
        'follow-ups-per-run',
        runs(30, () => ({})),
        runs(9, () => ({})),
      ).uncompared,
    ).toBe('few-runs-after');
  });

  it('shows what came before while no run came after', () => {
    const before = runs(OUTCOME_WINDOW_RUNS, () => ({ followUps: 2 }));

    expect(outcomeOf('follow-ups-per-run', before, [])).toMatchObject({
      before: 2,
      after: null,
      uncompared: 'few-runs-after',
    });
  });

  it('prices only runs with a known cost, and compares no costs in two currencies, giving no verdict', () => {
    const before = runs(30, () => ({ amount: 1, currency: 'USD' }));
    const unpriced = runs(10, () => ({ amount: null }));
    const inEuros = runs(10, () => ({ amount: 5, currency: 'EUR' }));

    expect(
      outcomeOf('cost-per-successful-run', before, unpriced),
    ).toMatchObject({
      after: null,
      runsAfter: 0,
      verdict: null,
    });
    expect(outcomeOf('cost-per-successful-run', before, inEuros)).toMatchObject(
      {
        before: null,
        after: null,
        currency: null,
        difference: null,
        verdict: null,
        uncompared: 'mixed-currencies',
      },
    );
  });

  it('has no cost per successful run and no verdict on it without a successful run', () => {
    const before = runs(30, () => ({ amount: 1 }));
    const after = runs(10, () => ({ amount: 1, sentBack: true }));

    expect(outcomeOf('cost-per-successful-run', before, after)).toMatchObject({
      after: null,
      difference: null,
      verdict: null,
      uncompared: 'no-successful-run',
    });
    expect(outcomeOf('sent-back-or-held-rate', before, after).verdict).toBe(
      'worse',
    );
  });

  it('compares like with like by run size, so a change in the task mix alone reads no clear difference', () => {
    const before = [
      ...runs(15, () => ({ size: 'small', followUps: 0 })),
      ...runs(15, () => ({ size: 'large', followUps: 4 })),
    ];
    const after = runs(10, () => ({ size: 'small', followUps: 0 }));
    const outcome = outcomeOf('follow-ups-per-run', before, after);

    expect(outcome).toMatchObject({
      before: 0,
      after: 0,
      verdict: 'no-clear-difference',
      likeWithLike: true,
      runsBefore: 15,
    });
  });

  it('weighs each size by its share of the runs after the change', () => {
    const before = [
      ...runs(15, () => ({ size: 'small', followUps: 0 })),
      ...runs(15, () => ({ size: 'large', followUps: 4 })),
    ];
    const after = [
      ...runs(8, () => ({ size: 'small', followUps: 0 })),
      ...runs(2, () => ({ size: 'large', followUps: 4 })),
    ];

    expect(outcomeOf('follow-ups-per-run', before, after)).toMatchObject({
      before: 0.8,
      after: 0.8,
      verdict: 'no-clear-difference',
      likeWithLike: true,
    });
  });

  it('pools the runs, and lets the interval carry the doubt, where a run has no size or a size has no run before', () => {
    const before = runs(30, () => ({ size: 'large', followUps: 4 }));
    const unsized = [...runs(9, () => ({ followUps: 0 })), run({ size: null })];
    const otherSize = runs(10, () => ({ size: 'small', followUps: 0 }));

    expect(outcomeOf('follow-ups-per-run', before, unsized)).toMatchObject({
      likeWithLike: false,
      verdict: 'better',
    });
    expect(outcomeOf('follow-ups-per-run', before, otherSize)).toMatchObject({
      likeWithLike: false,
      verdict: 'better',
    });
  });
});

describe('baselineRunsOf', () => {
  it('compares with the config before the change unless it ran too few runs and the config brought back ran enough', () => {
    const enough = runs(OUTCOME_WINDOW_RUNS, () => ({}));
    const few = runs(OUTCOME_WINDOW_RUNS - 1, () => ({}));
    const after = runs(OUTCOME_WINDOW_RUNS, () => ({}));

    expect(baselineRunsOf(enough, enough, after).baseline).toBe(
      'previous-config',
    );
    expect(baselineRunsOf(few, enough, after)).toEqual({
      baseline: 'restored-config',
      runs: enough,
    });
    expect(baselineRunsOf(few, few, after)).toEqual({
      baseline: 'previous-config',
      runs: few,
    });
  });

  it('counts only the runs before that can be compared with the runs after, size for size', () => {
    const previous = [
      ...runs(4, () => ({ size: 'small' })),
      ...runs(9, () => ({ size: 'large' })),
    ];
    const restored = runs(30, (at) => ({
      size: at % 2 === 0 ? 'small' : 'large',
    }));
    const after = runs(OUTCOME_WINDOW_RUNS, () => ({ size: 'small' }));

    expect(baselineRunsOf(previous, restored, after).baseline).toBe(
      'restored-config',
    );
    expect(outcomeOf('follow-ups-per-run', previous, after)).toMatchObject({
      runsBefore: 4,
      uncompared: 'few-runs-before',
    });
    expect(outcomeOf('follow-ups-per-run', restored, after)).toMatchObject({
      runsBefore: 15,
      uncompared: null,
    });
  });
});

describe('causeOfOlderOutcome', () => {
  it('gives an outcome stored without causes the cause its counts and window show', () => {
    const counts = { runsBefore: 8, runsAfter: OUTCOME_WINDOW_RUNS };

    expect(
      causeOfOlderOutcome('closed', { ...counts, verdict: 'better' }),
    ).toBeNull();
    expect(causeOfOlderOutcome('closed', { ...counts, verdict: null })).toBe(
      'few-runs-before',
    );
    expect(
      causeOfOlderOutcome('superseded', { ...counts, verdict: null }),
    ).toBe('superseded');
  });

  it('names no cause where the counts were enough, since an older outcome did not record whether the costs were in two currencies', () => {
    expect(
      causeOfOlderOutcome('closed', {
        runsBefore: OUTCOME_WINDOW_RUNS,
        runsAfter: OUTCOME_WINDOW_RUNS,
        verdict: null,
      }),
    ).toBeNull();
  });
});
