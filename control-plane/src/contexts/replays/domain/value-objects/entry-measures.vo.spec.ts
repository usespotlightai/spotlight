import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import { MeteredUse } from '@replays/domain/value-objects/metered-use.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { describe, expect, it } from 'vitest';

const USED = { calls: 2, inputTokens: 300, outputTokens: 20 };

describe('EntryMeasures', () => {
  it('counts only the tokens a run reported', () => {
    expect(
      EntryMeasures.of({
        ms: 60_000,
        steps: 10,
        errors: null,
        changedLines: 4,
        tokens: { input: 100, output: 50, cacheRead: null, cacheWrite: null },
        harnessCost: null,
        metered: MeteredUse.NONE,
        runSpent: ModelSpent.of([], 1),
      }).countedTokens,
    ).toEqual([100, 50]);
  });

  it('spends what a run measured before tools were metered reported to its harness, as it always did', () => {
    const measured = (
      harnessCost: Money | null,
      tokens: number | null,
      runSpent: ModelSpent | null = null,
    ) =>
      EntryMeasures.of({
        ms: 60_000,
        steps: 10,
        errors: null,
        changedLines: 4,
        tokens: {
          input: tokens,
          output: null,
          cacheRead: null,
          cacheWrite: null,
        },
        harnessCost,
        metered: MeteredUse.NONE,
        runSpent,
      });

    expect(measured(Money.of(0.5, 'USD'), 100).spent).toEqual(
      ModelSpent.of([Money.of(0.5, 'USD')], 0),
    );
    expect(measured(null, 100).spent).toEqual(ModelSpent.of([], 1));
    expect(measured(null, 0).spent).toEqual(ModelSpent.of([], 1));
    expect(measured(null, null).spent).toEqual(ModelSpent.none());
    expect(measured(null, 100, ModelSpent.none()).spent).toEqual(
      ModelSpent.none(),
    );
    expect(
      measured(null, 100).equals(measured(null, 100, ModelSpent.of([], 1))),
    ).toBe(false);
  });

  it('refuses a run with metered calls that does not say what it spent', () => {
    expect(() =>
      EntryMeasures.of({
        ms: 60_000,
        steps: 10,
        errors: null,
        changedLines: 4,
        tokens: { input: 1, output: 1, cacheRead: null, cacheWrite: null },
        harnessCost: null,
        metered: MeteredUse.of({
          calls: 1,
          inputTokens: 1,
          outputTokens: 1,
          cost: null,
        }),
        runSpent: null,
      }),
    ).toThrow(InvalidReplayError);
  });
});

describe('MeteredUse', () => {
  it('adds its cost to the run’s cost in one currency', () => {
    const metered = MeteredUse.of({ ...USED, cost: Money.of(0.02, 'USD') });

    expect(metered.costWith(Money.of(0.5, 'USD'))).toEqual(
      Money.of(0.52, 'USD'),
    );
  });

  it('leaves the run without a cost when either part is unknown or in another currency', () => {
    const priced = MeteredUse.of({ ...USED, cost: Money.of(0.02, 'USD') });
    const unpriced = MeteredUse.of({ ...USED, cost: null });

    expect(unpriced.costWith(Money.of(0.5, 'USD'))).toBeNull();
    expect(priced.costWith(null)).toBeNull();
    expect(priced.costWith(Money.of(0.5, 'EUR'))).toBeNull();
  });

  it('keeps the run’s cost without a metered call, and refuses a cost without one', () => {
    expect(
      MeteredUse.of({
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        cost: null,
      }).costWith(Money.of(0.5, 'USD')),
    ).toEqual(Money.of(0.5, 'USD'));
    expect(() =>
      MeteredUse.of({
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        cost: Money.of(0.02, 'USD'),
      }),
    ).toThrow(InvalidReplayError);
  });
});
