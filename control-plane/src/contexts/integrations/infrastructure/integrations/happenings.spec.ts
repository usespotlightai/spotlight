import { readEvents } from '@integrations/infrastructure/integrations/happenings';
import { compileIntegration } from '@integrations/infrastructure/integrations/integration.compile';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { EvaluationBudget } from '@platform/expressions/evaluation-budget';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

const happening = (name: string) => `
    - forEach: '\${{ body.items }}'
      when: '\${{ true }}'
      raise:
        happening: x.${name}
        label: A thing
        summary: A thing happened.
        marks:
          - kind: x.thing
            value: '\${{ item }}'
`;

const compiled = (events: string) => {
  const read = compileIntegration(
    parseYaml(`
integration: x
poll:
  every: 60s
  request:
    method: GET
    url: https://x.example.com/items
  events:${events}`),
    new CelExpressionEngine(),
  );

  if (!read.ok) {
    throw new Error('the poll does not compile');
  }

  return read.readable;
};

describe('reading a page for which there is no time', () => {
  const { poll, integration } = compiled(happening('one') + happening('two'));
  const reading = (budget: EvaluationBudget, items: readonly string[]) =>
    readEvents(
      poll?.events ?? [],
      (name) =>
        integration.declares.find((each) => each.happening.value === name) ??
        null,
      { ...budget.asVariable, body: { items } },
      () => false,
      async (_event, against) => {
        // A lookup beside which the time runs out.
        budget.spend({ workedMs: 1_000_000, tookMs: 0 });

        return against;
      },
      null,
      new Set(),
    );

  it('names every event that it did not reach before the cursor moves', async () => {
    await expect(
      reading(new EvaluationBudget(0), ['a']),
    ).resolves.toMatchObject({
      unread: 0,
      notRead: ['one', 'two'].map((each, at) => ({
        event: `x.${each}#0`,
        location: `poll.events[${at}].forEach`,
        reason: 'was not reached in time',
        later: false,
      })),
    });
  });

  it('names the event of what it gave up, and each that the next poll reads', async () => {
    await expect(
      reading(new EvaluationBudget(100_000), ['a']),
    ).resolves.toMatchObject({
      handled: [expect.any(String)],
      unread: 1,
      notRead: [
        {
          event: 'x.one#0',
          location: 'poll.events[0].when',
          reason: 'took all the time of the poll',
          later: false,
        },
        {
          event: 'x.two#0',
          location: 'poll.events[1].when',
          reason: 'was not read in time',
          later: true,
        },
      ],
    });
  });
});
