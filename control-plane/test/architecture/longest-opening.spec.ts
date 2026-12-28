import { TOKEN_TIMEOUT_MS } from '@github/infrastructure/github/github-app.access';
import {
  PASSING_FAILURE_WAITS_MS,
  TIMEOUT_MS,
} from '@github/infrastructure/github/github.rest';
import { HookDecision } from '@integrations/domain/value-objects/hook-decision.vo';
import { LONGEST_OPENING_MS } from '@work/domain/services/longest-opening';
import { expect, it } from 'vitest';

it('counts for an opening of a pull request the times that GitHub and the hooks really have', () => {
  const hooks = HookDecision.budgetFrom(new Date(0), null).getTime();
  const call = PASSING_FAILURE_WAITS_MS.reduce<number>(
    (sum, wait) => sum + wait + TIMEOUT_MS,
    TIMEOUT_MS,
  );

  expect(LONGEST_OPENING_MS).toBe(TOKEN_TIMEOUT_MS + hooks + 2 * call);
});
