import type { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';

// What Spotlight's git proxy tells git when GitHub sent it no answer. Git prints it as `remote: …`, so it reaches the run's fetch failure (R11-P1-94).
export const GITHUB_UNANSWERED_CLAUSE = 'Spotlight could not reach GitHub';
export const GITHUB_UNANSWERED = `${GITHUB_UNANSWERED_CLAUSE}.`;

const SAID = new RegExp(`\\b${GITHUB_UNANSWERED_CLAUSE}\\b`);

/** True for a run that could not fetch because GitHub sent Spotlight's git proxy no answer, as the proxy told git. */
export const githubUnansweredFetch = (outcome: RunOutcome): boolean =>
  outcome.failure?.code === 'unfetched' &&
  outcome.detail !== null &&
  SAID.test(outcome.detail);
