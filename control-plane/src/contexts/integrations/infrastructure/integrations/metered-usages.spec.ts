import type { UsageIR } from '@integrations/infrastructure/integrations/integration.compile';
import { meteredFrom } from '@integrations/infrastructure/integrations/metered-usages';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { describe, expect, it } from 'vitest';

const expressions = new CelExpressionEngine();

const read = (source: string) => expressions.compile(source);

const WORKERS_AI: UsageIR = {
  inputTokens: read('response.result.usage.prompt_tokens'),
  outputTokens: read('response.result.usage.completion_tokens'),
  cost: read('double(response.result.usage.total_tokens) * 0.000002'),
  currency: { parts: ['USD'] },
  model: { parts: [read('response.result.model')] },
};

const answered = (usage: Readonly<Record<string, unknown>>) => ({
  response: {
    result: {
      model: '@cf/clairic/extract-1',
      usage,
    },
  },
  status: 200,
  capture: {},
});

describe('reading what a model call used from its response', () => {
  it('reads the tokens, cost and model the response reports', () => {
    expect(
      meteredFrom(
        WORKERS_AI,
        answered({
          prompt_tokens: 1_200,
          completion_tokens: 80,
          total_tokens: 1_280,
        }),
      ),
    ).toEqual({
      model: '@cf/clairic/extract-1',
      inputTokens: 1_200,
      outputTokens: 80,
      cost: { amount: 1_280 * 0.000002, currency: 'USD' },
      unread: [],
    });
  });

  it('reads whole numbers that the expression writes as integers', () => {
    expect(
      meteredFrom(
        {
          ...WORKERS_AI,
          inputTokens: read('1200'),
          cost: null,
          currency: null,
        },
        answered({ completion_tokens: 80 }),
      ),
    ).toMatchObject({ inputTokens: 1_200, outputTokens: 80, cost: null });
  });

  it('leaves out what the action does not read', () => {
    expect(
      meteredFrom(
        {
          inputTokens: read('response.result.usage.prompt_tokens'),
          outputTokens: null,
          cost: null,
          currency: null,
          model: null,
        },
        answered({ prompt_tokens: 12 }),
      ),
    ).toEqual({
      model: null,
      inputTokens: 12,
      outputTokens: null,
      cost: null,
      unread: [],
    });
  });

  it('counts the call unpriced and names what it found nothing for', () => {
    expect(meteredFrom(WORKERS_AI, answered({ prompt_tokens: 12 }))).toEqual({
      model: '@cf/clairic/extract-1',
      inputTokens: 12,
      outputTokens: null,
      cost: null,
      unread: ['cost', 'output_tokens'],
    });
  });

  it.each(['many', -1, 1.5])(
    'drops an input count of %s and keeps the rest',
    (prompt) => {
      expect(
        meteredFrom(
          WORKERS_AI,
          answered({
            prompt_tokens: prompt,
            completion_tokens: 80,
            total_tokens: 1_280,
          }),
        ),
      ).toMatchObject({
        inputTokens: null,
        outputTokens: 80,
        cost: { amount: 1_280 * 0.000002, currency: 'USD' },
        unread: ['input_tokens'],
      });
    },
  );

  it('counts the call unpriced when the currency it reads is no ISO 4217 code', () => {
    expect(
      meteredFrom(
        { ...WORKERS_AI, currency: { parts: [read('response.currency')] } },
        {
          status: 200,
          capture: {},
          response: {
            currency: 'dollars',
            result: {
              model: 'extract-1',
              usage: {
                prompt_tokens: 1,
                completion_tokens: 1,
                total_tokens: 2,
              },
            },
          },
        },
      ),
    ).toMatchObject({ cost: null, unread: ['currency'] });
  });
});
