import {
  ModelUsage,
  runCostOf,
} from '@shared-kernel/domain/value-objects/model-usage.vo';
import { describe, expect, it } from 'vitest';

describe('ModelUsage', () => {
  it('adds two usages, summing their costs per currency', () => {
    const one = ModelUsage.none().with({
      inputTokens: 10,
      outputTokens: 2,
      cost: { amount: 0.1, currency: 'USD' },
    });
    const other = ModelUsage.none()
      .with({
        inputTokens: 5,
        outputTokens: null,
        cost: { amount: 0.2, currency: 'USD' },
      })
      .with({
        inputTokens: null,
        outputTokens: 3,
        cost: { amount: 1, currency: 'EUR' },
      })
      .with({ inputTokens: 1, outputTokens: 1, cost: null });

    expect(
      one.plus(other).equals(
        ModelUsage.rehydrate({
          calls: 4,
          inputTokens: 16,
          outputTokens: 6,
          costs: [
            { amount: 0.3, currency: 'USD' },
            { amount: 1, currency: 'EUR' },
          ],
          unpriced: 1,
        }),
      ),
    ).toBe(true);
    expect(ModelUsage.none().plus(ModelUsage.none())).toEqual(
      ModelUsage.none(),
    );
  });
});

describe('runCostOf', () => {
  const HARNESS = { amount: 0.1, currency: 'USD' };

  it('adds what tools spent to the harness cost in one currency, rounded to millionths', () => {
    expect(
      runCostOf(HARNESS, {
        calls: 2,
        cost: { amount: 0.2000004, currency: 'USD' },
      }),
    ).toEqual({ amount: 0.3, currency: 'USD' });
  });

  it('is the harness cost when no tool called a model', () => {
    expect(runCostOf(HARNESS, { calls: 0, cost: null })).toEqual(HARNESS);
    expect(runCostOf(null, { calls: 0, cost: null })).toBeNull();
  });

  it('is unknown when a part is unpriced or the currencies differ', () => {
    expect(runCostOf(HARNESS, { calls: 1, cost: null })).toBeNull();
    expect(
      runCostOf(null, { calls: 1, cost: { amount: 0.2, currency: 'USD' } }),
    ).toBeNull();
    expect(
      runCostOf(HARNESS, { calls: 1, cost: { amount: 0.2, currency: 'EUR' } }),
    ).toBeNull();
  });
});
