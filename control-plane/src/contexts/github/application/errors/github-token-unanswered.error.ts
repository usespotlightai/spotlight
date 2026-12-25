import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';

/** GitHub sent no answer when Spotlight asked for a token, so what the token was for was never sent. */
export class GitHubTokenUnansweredError extends GitHubUnansweredError {
  constructor(request: string, cause: unknown) {
    super(request, cause);
    this.name = 'GitHubTokenUnansweredError';
  }
}
