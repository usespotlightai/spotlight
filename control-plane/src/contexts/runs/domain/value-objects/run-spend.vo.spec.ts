import { Money } from '@runs/domain/value-objects/money.vo';
import { RunSpend } from '@runs/domain/value-objects/run-spend.vo';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';
import { describe, expect, it } from 'vitest';

const priced = (amount: number, currency = 'USD') =>
  ModelUsage.none().with({
    inputTokens: 10,
    outputTokens: 5,
    cost: { amount, currency },
  });

describe('RunSpend', () => {
  it('totals what the harness and the tools’ models spent, rounded to millionths', () => {
    const spend = RunSpend.of({
      harness: Money.of(0.1, 'USD'),
      metered: priced(0.2),
    });

    expect(spend.totalCost).toEqual(Money.of(0.3, 'USD'));
    expect(spend.meteredCost).toEqual(Money.of(0.2, 'USD'));
  });

  it('keeps the tools’ cost with no total when the harness is unpriced', () => {
    const spend = RunSpend.of({ harness: null, metered: priced(0.2) });

    expect(spend.totalCost).toBeNull();
    expect(spend.meteredCost).toEqual(Money.of(0.2, 'USD'));
  });

  it('has no total when the parts are in different currencies', () => {
    const spend = RunSpend.of({
      harness: Money.of(0.1, 'USD'),
      metered: priced(0.2, 'EUR'),
    });

    expect(spend.totalCost).toBeNull();
    expect(spend.meteredCost).toEqual(Money.of(0.2, 'EUR'));
  });

  it('has no total and no tools’ cost when a tool call is unpriced', () => {
    const spend = RunSpend.of({
      harness: Money.of(0.1, 'USD'),
      metered: priced(0.2).with({
        inputTokens: 1,
        outputTokens: null,
        cost: null,
      }),
    });

    expect(spend.totalCost).toBeNull();
    expect(spend.meteredCost).toBeNull();
  });

  it('has no tools’ cost when no tool called a model', () => {
    const spend = RunSpend.of({
      harness: Money.of(0.1, 'USD'),
      metered: ModelUsage.none(),
    });

    expect(spend.totalCost).toEqual(Money.of(0.1, 'USD'));
    expect(spend.meteredCost).toBeNull();
  });
});
