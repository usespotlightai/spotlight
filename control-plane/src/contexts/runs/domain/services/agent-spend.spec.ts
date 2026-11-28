import { agentSpendOf } from '@runs/domain/services/agent-spend';
import { Money } from '@runs/domain/value-objects/money.vo';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';
import { describe, expect, it } from 'vitest';

const NONE = ModelUsage.none();

describe('agentSpendOf', () => {
  it('spends what each session cost in its currency, counts every unpriced session, and nothing for a run that called no model', () => {
    const usd = Money.of(0.42, 'USD');
    const eur = Money.of(0.1, 'EUR');

    expect(
      agentSpendOf({
        costs: [usd],
        unpricedSessions: 0,
        called: true,
        metered: NONE,
      }),
    ).toEqual({ spentCosts: [usd], unpricedCalls: 0 });
    expect(
      agentSpendOf({
        costs: [usd, eur],
        unpricedSessions: 2,
        called: true,
        metered: NONE,
      }),
    ).toEqual({ spentCosts: [usd, eur], unpricedCalls: 2 });
    expect(
      agentSpendOf({
        costs: [],
        unpricedSessions: 0,
        called: false,
        metered: NONE,
      }),
    ).toEqual({ spentCosts: [], unpricedCalls: 0 });
    expect(
      agentSpendOf({
        costs: [],
        unpricedSessions: 0,
        called: true,
        metered: NONE,
      }),
    ).toEqual({ spentCosts: [], unpricedCalls: 1 });
  });

  it('spends what metered tool calls cost in each currency beside the harness, and counts each unpriced call', () => {
    const metered = NONE.with({
      inputTokens: 10,
      outputTokens: 2,
      cost: { amount: 0.25, currency: 'USD' },
    })
      .with({
        inputTokens: 1,
        outputTokens: 1,
        cost: { amount: 0.5, currency: 'EUR' },
      })
      .with({ inputTokens: 3, outputTokens: null, cost: null });

    expect(
      agentSpendOf({
        costs: [Money.of(1, 'USD')],
        unpricedSessions: 0,
        called: true,
        metered,
      }),
    ).toEqual({
      spentCosts: [Money.of(1.25, 'USD'), Money.of(0.5, 'EUR')],
      unpricedCalls: 1,
    });
    expect(
      agentSpendOf({ costs: [], unpricedSessions: 1, called: true, metered }),
    ).toEqual({
      spentCosts: [Money.of(0.25, 'USD'), Money.of(0.5, 'EUR')],
      unpricedCalls: 2,
    });
  });
});
