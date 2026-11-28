import { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import { describe, expect, it } from 'vitest';

const REPORTED = {
  model: ' clairic-1 ',
  inputTokens: 300,
  outputTokens: 40,
  cost: 0.002,
  currency: 'usd',
  unread: [],
};

describe('MeteredUsage', () => {
  it('keeps the tokens, the cost in its ISO 4217 currency and the model', () => {
    expect(MeteredUsage.reported(REPORTED)).toEqual({
      model: 'clairic-1',
      inputTokens: 300,
      outputTokens: 40,
      cost: { amount: 0.002, currency: 'USD' },
      unread: [],
    });
  });

  it('counts a call that reports no tokens and no cost', () => {
    expect(
      MeteredUsage.reported({
        ...REPORTED,
        inputTokens: null,
        outputTokens: null,
        cost: null,
      }),
    ).toMatchObject({ inputTokens: null, outputTokens: null, cost: null });
  });

  it('drops a count out of range and names it', () => {
    expect(
      MeteredUsage.reported({ ...REPORTED, inputTokens: -1 }),
    ).toMatchObject({ inputTokens: null, unread: ['input_tokens'] });
    expect(
      MeteredUsage.reported({ ...REPORTED, outputTokens: 0.5 }),
    ).toMatchObject({ outputTokens: null, unread: ['output_tokens'] });
  });

  it.each([Number.NaN, -0.1])(
    'leaves the call unpriced when the cost is %s',
    (cost) => {
      expect(MeteredUsage.reported({ ...REPORTED, cost })).toMatchObject({
        inputTokens: 300,
        cost: null,
        unread: ['cost'],
      });
    },
  );

  it.each([null, 'US$'])(
    'leaves the call unpriced when the currency is %s',
    (currency) => {
      expect(MeteredUsage.reported({ ...REPORTED, currency })).toMatchObject({
        cost: null,
        unread: ['currency'],
      });
    },
  );

  it('keeps the fields the integration could not read', () => {
    expect(
      MeteredUsage.reported({
        ...REPORTED,
        model: null,
        cost: null,
        unread: ['model', 'cost'],
      }),
    ).toMatchObject({ model: null, cost: null, unread: ['cost', 'model'] });
  });
});
