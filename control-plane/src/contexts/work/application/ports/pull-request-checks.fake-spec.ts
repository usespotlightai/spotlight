import type { PullRequestChecksPort } from '@work/application/ports/pull-request-checks.port';
import { PullRequestChecks } from '@work/domain/value-objects/pull-request-checks.vo';

/** Reads the given checks for every pull request it is asked about, and no checks (`none`) for any other. */
export const pullRequestChecks = (
  read: readonly PullRequestChecks[] = [],
): PullRequestChecksPort => ({
  onHeads: async (_workspaceId, pullRequests) =>
    pullRequests.map(
      (asked) =>
        read.find((each) => asked.equals(each.pullRequest)) ??
        PullRequestChecks.of({ pullRequest: asked, state: 'none' }),
    ),
});
