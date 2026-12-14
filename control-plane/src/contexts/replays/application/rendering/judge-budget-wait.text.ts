import type { JudgeBudgetWait } from '@replays/domain/value-objects/judge-budget-wait.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';

const money = (of: Money): string => `${of.amount.toFixed(2)} ${of.currency}`;

// One sentence naming the monthly_ceiling that lets the waiting judging go ahead; a month Spotlight sizes is set, a written one raised.
export const judgeBudgetWaitText = (wait: JudgeBudgetWait): string => {
  const verb = wait.sized ? 'set' : 'raise';
  const to = `${verb} monthly_ceiling to at least ${money(wait.needed)}`;

  return wait.kind === 'proposal'
    ? `A judge proposal waits on the line's monthly search ceiling; ${to} to prove it.`
    : `Judging the newest reading twice waits on the line's monthly search ceiling; ${to}.`;
};
