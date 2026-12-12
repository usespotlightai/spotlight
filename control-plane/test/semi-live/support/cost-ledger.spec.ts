import { describe, expect, it } from 'vitest';

import { CostCapReached, CostLedger } from './cost-ledger';

describe('CostLedger', () => {
  it('gives a session its own limit while the cap leaves more', () => {
    expect(new CostLedger(5).budgetFor(0.6, 0.1)).toBe(0.6);
  });

  it('leaves a margin under the cap for a session that runs past its budget', () => {
    const ledger = new CostLedger(1);

    ledger.charge('one', 0.7, 0.7);

    expect(ledger.budgetFor(0.6, 0.1)).toBeCloseTo(0.25);
  });

  it('widens the margin to the largest overrun seen', () => {
    const ledger = new CostLedger(2);

    ledger.charge('one', 0.8, 0.6);

    expect(ledger.margin).toBeCloseTo(0.2);
    expect(ledger.budgetFor(1, 0.1)).toBeCloseTo(1);
  });

  it('stops the run when the cap leaves less than a session needs', () => {
    const ledger = new CostLedger(1);

    ledger.charge('one', 0.9, 0.9);

    expect(() => ledger.budgetFor(0.6, 0.1)).toThrow(CostCapReached);
  });

  it('refuses a cap that is not a positive amount', () => {
    expect(() => new CostLedger(Number.NaN)).toThrow(/positive/);
    expect(() => new CostLedger(0)).toThrow(/positive/);
  });
});
