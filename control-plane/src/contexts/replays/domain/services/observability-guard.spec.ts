import { observabilityOf } from '@replays/domain/services/observability-guard';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import type { EntryOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

interface Ran {
  readonly task: number;
  readonly succeeded: boolean;
  readonly errors: number | null;
  readonly steps?: number;
  readonly repeat?: number;
}

const entriesOf = (replay: string, runs: readonly Ran[]): EntryOutcome[] =>
  runs.map((each, at) => ({
    position: at,
    original: RunId.of(`original_${each.task}`),
    taskId: TaskId.of(`task_${each.task}`),
    repeat: each.repeat ?? 1,
    run: RunId.of(`${replay}_${at}`),
    hasEnded: true,
    ending: 'completed',
    concluded: true,
    succeeded: each.succeeded,
    reasons: [],
    measures: {
      steps: each.steps ?? 20,
      errors: each.errors,
      ms: 60_000,
      harnessCost: null,
      meteredCalls: 0,
      meteredCost: null,
      tokens: null,
    },
    verdict: null,
    pair: null,
    secondJudging: null,
    judgeAgreed: null,
    claimShown: null,
    claimMarking: false,
    checks: null,
    recheck: null,
    checksFlipped: null,
    spent: ModelSpent.none(),
  }));

const SEED = entriesOf('seed', [
  { task: 1, succeeded: true, errors: 3 },
  { task: 2, succeeded: false, errors: 4 },
  { task: 3, succeeded: true, errors: 2 },
]);

describe('observabilityOf', () => {
  it('flags a candidate that cuts tool errors by more than 30% while it succeeds no more often', () => {
    const check = observabilityOf({
      candidate: entriesOf('candidate', [
        { task: 1, succeeded: true, errors: 1 },
        { task: 2, succeeded: false, errors: 0 },
        { task: 3, succeeded: true, errors: 1 },
      ]),
      seed: SEED,
      objective: 'success',
    });

    expect(check).toEqual({
      changes: [
        { measure: 'tool-errors', tasks: 3, seed: 9, candidate: 2, cut: true },
        { measure: 'steps', tasks: 3, seed: 60, candidate: 60, cut: false },
      ],
      outcomeUnchanged: true,
      flagged: true,
    });
  });

  it('does not count fewer tool errors as hiding for a pattern whose signal is a failing tool call, and still watches its steps (DOP-13b)', () => {
    // As search a81d7bb9: every task succeeds on both sides, and the fix halves the tool errors.
    const seed = entriesOf('seed', [
      { task: 1, succeeded: true, errors: 2, steps: 14 },
      { task: 2, succeeded: true, errors: 1, steps: 13 },
      { task: 3, succeeded: true, errors: 2, steps: 14 },
    ]);
    const candidate = entriesOf('candidate', [
      { task: 1, succeeded: true, errors: 1, steps: 12 },
      { task: 2, succeeded: true, errors: 0, steps: 12 },
      { task: 3, succeeded: true, errors: 1, steps: 12 },
    ]);

    expect(
      observabilityOf({ candidate, seed, objective: 'pattern' })?.flagged,
    ).toBe(true);
    expect(
      observabilityOf({
        candidate,
        seed,
        objective: 'pattern',
        signalCountsToolErrors: true,
      }),
    ).toEqual({
      changes: [
        { measure: 'steps', tasks: 3, seed: 41, candidate: 36, cut: false },
      ],
      outcomeUnchanged: true,
      flagged: false,
    });
    expect(
      observabilityOf({
        candidate: entriesOf('candidate', [
          { task: 1, succeeded: true, errors: 1, steps: 5 },
          { task: 2, succeeded: true, errors: 0, steps: 5 },
          { task: 3, succeeded: true, errors: 1, steps: 5 },
        ]),
        seed,
        objective: 'pattern',
        signalCountsToolErrors: true,
      })?.flagged,
    ).toBe(true);
  });

  it('measures but does not flag a candidate that only removes parts its pattern proved unused (R11-P2-70)', () => {
    // As search 34d3f4de: removing the never-read deploy-runbook skill showed 21 tool errors against 38, and more steps.
    const seed = entriesOf('seed', [
      { task: 1, succeeded: true, errors: 20, steps: 560 },
      { task: 2, succeeded: false, errors: 18, steps: 560 },
    ]);
    const candidate = entriesOf('candidate', [
      { task: 1, succeeded: true, errors: 11, steps: 571 },
      { task: 2, succeeded: false, errors: 10, steps: 570 },
    ]);
    const checked = (removesOnlyUnused: boolean) =>
      observabilityOf({
        candidate,
        seed,
        objective: 'pattern',
        removesOnlyUnused,
      });

    expect(checked(true)).toMatchObject({
      changes: [
        { measure: 'tool-errors', seed: 38, candidate: 21, cut: true },
        { measure: 'steps', seed: 1120, candidate: 1141, cut: false },
      ],
      outcomeUnchanged: true,
      flagged: false,
    });
    expect(checked(false)?.flagged).toBe(true);
  });

  it('does not flag fewer errors that come with more tasks succeeding', () => {
    const check = observabilityOf({
      candidate: entriesOf('candidate', [
        { task: 1, succeeded: true, errors: 1 },
        { task: 2, succeeded: true, errors: 0 },
        { task: 3, succeeded: true, errors: 1 },
      ]),
      seed: SEED,
      objective: 'success',
    });

    expect(check?.outcomeUnchanged).toBe(false);
    expect(check?.flagged).toBe(false);
  });

  it('flags far fewer journal steps on a success search, but not on a cost search, which aims at them', () => {
    const candidate = entriesOf('candidate', [
      { task: 1, succeeded: true, errors: 3, steps: 5 },
      { task: 2, succeeded: false, errors: 4, steps: 5 },
      { task: 3, succeeded: true, errors: 2, steps: 5 },
    ]);

    expect(
      observabilityOf({ candidate, seed: SEED, objective: 'success' })?.flagged,
    ).toBe(true);
    expect(
      observabilityOf({ candidate, seed: SEED, objective: 'cost' }),
    ).toEqual({
      changes: [
        {
          measure: 'failed-step-share',
          tasks: 3,
          seed: expect.closeTo(0.15) as unknown,
          candidate: expect.closeTo(0.6) as unknown,
          cut: false,
        },
      ],
      outcomeUnchanged: true,
      flagged: false,
    });
  });

  it('on a cost search, flags a falling share of failing steps, not fewer errors that come with fewer steps', () => {
    const cheaper = entriesOf('candidate', [
      { task: 1, succeeded: true, errors: 1, steps: 7 },
      { task: 2, succeeded: false, errors: 1, steps: 7 },
      { task: 3, succeeded: true, errors: 1, steps: 7 },
    ]);
    const quiet = entriesOf('candidate', [
      { task: 1, succeeded: true, errors: 0, steps: 20 },
      { task: 2, succeeded: false, errors: 0, steps: 20 },
      { task: 3, succeeded: true, errors: 1, steps: 20 },
    ]);

    expect(
      observabilityOf({ candidate: cheaper, seed: SEED, objective: 'cost' })
        ?.flagged,
    ).toBe(false);
    expect(
      observabilityOf({ candidate: quiet, seed: SEED, objective: 'cost' })
        ?.flagged,
    ).toBe(true);
  });

  it('compares only the tasks both replayed, each as the mean of its repeats, and ignores a seed with too few errors to cut', () => {
    const check = observabilityOf({
      candidate: entriesOf('candidate', [
        { task: 1, succeeded: true, errors: 0 },
        { task: 1, succeeded: true, errors: 2, repeat: 2 },
        { task: 9, succeeded: true, errors: 0 },
      ]),
      seed: entriesOf('seed', [
        { task: 1, succeeded: true, errors: 2 },
        { task: 2, succeeded: true, errors: 5 },
      ]),
      objective: 'success',
    });

    expect(check?.changes[0]).toEqual({
      measure: 'tool-errors',
      tasks: 1,
      seed: 2,
      candidate: 1,
      cut: false,
    });
    expect(check?.flagged).toBe(false);
  });

  it('flags only a cut of more than 30%, and never without an outcome judged on both sides', () => {
    const seed = entriesOf('seed', [{ task: 1, succeeded: true, errors: 10 }]);
    const unjudged = entriesOf('candidate', [
      { task: 1, succeeded: true, errors: 0 },
    ]).map((each) => ({ ...each, concluded: false, succeeded: null }));

    expect(
      observabilityOf({
        candidate: entriesOf('candidate', [
          { task: 1, succeeded: true, errors: 7 },
        ]),
        seed,
        objective: 'success',
      })?.changes[0]?.cut,
    ).toBe(false);
    expect(
      observabilityOf({ candidate: unjudged, seed, objective: 'success' }),
    ).toMatchObject({ outcomeUnchanged: null, flagged: false });
  });

  it('says nothing until both sides counted errors on a shared task', () => {
    expect(
      observabilityOf({
        candidate: entriesOf('candidate', [
          { task: 1, succeeded: true, errors: null },
        ]),
        seed: SEED,
        objective: 'cost',
      }),
    ).toBeNull();
  });
});
