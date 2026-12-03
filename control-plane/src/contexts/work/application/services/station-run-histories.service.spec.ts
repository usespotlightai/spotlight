import type { MeasuredRunUsageFacts } from '@runs/application/ports/run-usage-reader.port';
import { historyUsageOf } from '@work/application/services/station-run-histories.service';
import { describe, expect, it } from 'vitest';

const usage = (
  spent: MeasuredRunUsageFacts['spent'],
): MeasuredRunUsageFacts => ({
  known: true,
  ms: 60_000,
  steps: 12,
  errors: 0,
  changedLines: 0,
  contextTokens: 40_000,
  contextWindow: 200_000,
  contextOverflowed: false,
  totalCost: { amount: 0.5, currency: 'USD' },
  meteredCost: null,
  spent,
  tokens: { input: null, output: null, cacheRead: null, cacheWrite: null },
});

describe('historyUsageOf', () => {
  it('shows what a run spent in every currency and its unpriced calls, as kept when its usage was recorded', () => {
    expect(
      historyUsageOf(
        usage({
          costs: [
            { amount: 0.5, currency: 'USD' },
            { amount: 0.2, currency: 'EUR' },
          ],
          unpricedCalls: 1,
        }),
      ),
    ).toMatchObject({
      known: true,
      totalCost: 0.5,
      currency: 'USD',
      spentCosts: [
        { amount: 0.5, currency: 'USD' },
        { amount: 0.2, currency: 'EUR' },
      ],
      unpricedCalls: 1,
    });
  });

  it('says the usage of a run whose usage could not be recorded is unknown, with why and no measure in place of zeros', () => {
    expect(
      historyUsageOf({ known: false, reason: 'recording-failed' }),
    ).toEqual({ known: false, reason: 'recording-failed' });
  });

  it('shows no usage for a run whose usage is not recorded yet', () => {
    expect(historyUsageOf(null)).toBeNull();
  });
});
