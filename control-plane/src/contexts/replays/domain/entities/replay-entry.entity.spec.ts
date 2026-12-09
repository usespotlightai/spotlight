import { ReplayEntry } from '@replays/domain/entities/replay-entry.entity';
import { NOW } from '@replays/domain/replays.fake-spec';
import { EntryJudging } from '@replays/domain/value-objects/entry-judging.vo';
import { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import { MeteredUse } from '@replays/domain/value-objects/metered-use.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const stored = (
  run: RunId | null,
  slot: number | null,
  claimJudgings: readonly EntryJudging[] = [],
) =>
  ReplayEntry.rehydrate({
    position: 0,
    original: RunId.of('original_0'),
    taskId: TaskId.of('task_0'),
    repeat: 1,
    run,
    slot,
    queued: false,
    fingerprint: null,
    queueAttempts: 0,
    unreplayableReason: null,
    notRun: false,
    end: null,
    measures: null,
    checks: null,
    judging: null,
    generationSpent: null,
    succeeded: null,
    reasons: [],
    secondJudging: null,
    claimJudgings,
    recheck: null,
    pairing: null,
    skippedHooks: [],
    skippedHooksAttempt: 0,
    retried: [],
    dueAt: null,
  });

describe('ReplayEntry', () => {
  it('loads the marks of a pattern claim only on a judged run', () => {
    expect(() =>
      stored(null, null, [EntryJudging.requested(), EntryJudging.requested()]),
    ).toThrow(InconsistentStateError);
  });

  it('loads an entry that occupies a runner only with the run slot it holds', () => {
    expect(stored(RunId.of('run_0'), 1).slot).toBe(1);
    expect(() => stored(RunId.of('run_0'), null)).toThrow(
      InconsistentStateError,
    );
  });

  it('refuses a run slot that is no pool position', () => {
    expect(() => stored(RunId.of('run_0'), -1)).toThrow(InconsistentStateError);
    expect(() => stored(RunId.of('run_0'), 0.5)).toThrow(
      InconsistentStateError,
    );
  });

  it('costs its run by the harness and the models its tools called, in one record', () => {
    const metered = MeteredUse.of({
      calls: 1,
      inputTokens: 20,
      outputTokens: 2,
      cost: Money.of(0.1, 'USD'),
    });
    const measures = EntryMeasures.of({
      ms: 1_000,
      steps: 2,
      errors: null,
      changedLines: null,
      harnessCost: Money.of(0.5, 'USD'),
      metered,
      runSpent: ModelSpent.of([Money.of(0.6, 'USD')], 0),
      tokens: { input: 10, output: 5, cacheRead: null, cacheWrite: null },
    });
    const ended = stored(RunId.of('run_0'), 0).ended(
      RunEnd.of({
        result: 'completed',
        failure: null,
        stopped: false,
        asked: false,
        next: null,
        at: NOW,
      }),
    );

    expect(ended.totalCost).toBeNull();
    expect(ended.hasEnded).toBe(false);

    const measured = ended.measured(measures);

    expect(measured.totalCost).toEqual(Money.of(0.6, 'USD'));
    expect(measured.measures?.harnessCost).toEqual(Money.of(0.5, 'USD'));
    expect(measured.measures?.metered).toBe(metered);
    expect(measured.tokens).toBe(15);
    expect(measured.hasEnded).toBe(true);
    expect(measured.measured(measures)).toBe(measured);
    expect(measured.spent).toEqual(ModelSpent.of([Money.of(0.6, 'USD')], 0));
  });

  it('spends every cost its run knows where a tool call is unpriced or in another currency', () => {
    const measures = EntryMeasures.of({
      ms: 1_000,
      steps: 2,
      errors: null,
      changedLines: null,
      harnessCost: Money.of(0.5, 'USD'),
      metered: MeteredUse.of({
        calls: 2,
        inputTokens: 20,
        outputTokens: 2,
        cost: null,
      }),
      runSpent: ModelSpent.of([Money.of(0.5, 'USD'), Money.of(0.1, 'EUR')], 1),
      tokens: { input: 10, output: 5, cacheRead: null, cacheWrite: null },
    });
    const measured = stored(RunId.of('run_0'), 0).measured(measures);

    expect(measured.totalCost).toBeNull();
    expect(measured.spent).toEqual(
      ModelSpent.of([Money.of(0.5, 'USD'), Money.of(0.1, 'EUR')], 1),
    );
  });
});
