import { MeteredSpend } from '@insights/domain/value-objects/metered-spend.vo';
import { RunUsage } from '@insights/domain/value-objects/run-usage.vo';
import { describe, expect, it } from 'vitest';

const USED = { calls: 2, inputTokens: 900, outputTokens: 30 };

const usageWith = (metered: MeteredSpend, harnessCurrency = 'USD'): RunUsage =>
  RunUsage.of({
    ms: 60_000,
    steps: 4,
    errors: 0,
    changedLines: 10,
    contextTokens: null,
    contextWindow: null,
    contextOverflowed: false,
    harnessCost: 0.4,
    harnessCurrency,
    metered,
    tokens: { input: 1_000, output: 200, cacheRead: null, cacheWrite: null },
  });

describe('RunUsage spend', () => {
  it('adds what tools spent to what the harness reported', () => {
    const usage = usageWith(
      MeteredSpend.of({ ...USED, cost: { amount: 0.1, currency: 'USD' } }),
    );

    expect(usage.spend).toEqual({ amount: 0.5, currency: 'USD' });
    expect(usage.harnessSpend).toEqual({ amount: 0.4, currency: 'USD' });
  });

  it('is what the harness reported when no tool used a model', () => {
    expect(usageWith(MeteredSpend.NONE).spend).toEqual({
      amount: 0.4,
      currency: 'USD',
    });
  });

  it('is unknown when tools’ cost is unknown or in another currency', () => {
    expect(
      usageWith(MeteredSpend.of({ ...USED, cost: null })).spend,
    ).toBeNull();
    expect(
      usageWith(
        MeteredSpend.of({ ...USED, cost: { amount: 0.1, currency: 'USD' } }),
        'EUR',
      ).spend,
    ).toBeNull();
  });
});

describe('MeteredSpend', () => {
  it('refuses a negative tool cost', () => {
    expect(() =>
      MeteredSpend.of({ ...USED, cost: { amount: -0.1, currency: 'USD' } }),
    ).toThrow('metered cost cannot be negative');
  });

  it('refuses tokens or a cost without a metered call', () => {
    expect(() => MeteredSpend.of({ ...USED, calls: 0, cost: null })).toThrow(
      'metered tokens and cost need a metered call',
    );
  });
});
