import type { PullRequestChecksPort } from '@work/application/ports/pull-request-checks.port';
import type { PullRequestChecks } from '@work/domain/value-objects/pull-request-checks.vo';

/** Reads the given checks for every pull request it is asked about, and none by default. */
export const pullRequestChecks = (
  read: readonly PullRequestChecks[] = [],
): PullRequestChecksPort => ({
  onHeads: async (_workspaceId, pullRequests) =>
    read.filter((each) =>
      pullRequests.some((asked) => asked.equals(each.pullRequest)),
    ),
});
