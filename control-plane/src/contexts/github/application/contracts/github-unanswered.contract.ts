import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';

/** True for a call GitHub sent no answer to: it was never reached, or it went quiet. */
export const isGitHubUnanswered = (error: unknown): boolean =>
  error instanceof GitHubUnansweredError;
