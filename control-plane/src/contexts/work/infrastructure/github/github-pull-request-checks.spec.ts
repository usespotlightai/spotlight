import type { CheckRunsPort } from '@github/application/ports/check-runs.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { GitHubPullRequestChecks } from '@work/infrastructure/github/github-pull-request-checks';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const RED = PullRequestUrl.of('https://github.com/acme/api/pull/61');
const GONE = PullRequestUrl.of('https://github.com/acme/web/pull/9');

const checkRuns: CheckRunsPort = {
  onHead: vi.fn(),
  failedInSuite: vi.fn(),
  branchState: vi.fn(),
  branchHead: vi.fn(),
  rerunFailedJobs: vi.fn(),
  publish: vi.fn(),
  headState: vi.fn(
    async (_workspaceId: WorkspaceId, pullRequest: PullRequestUrl) => {
      if (pullRequest.equals(GONE)) {
        throw new Error('GitHub would not return acme/web#9');
      }

      return {
        commit: 'b0236dc6',
        state: 'failing' as const,
        checks: [
          {
            name: 'api / test',
            state: 'failed' as const,
            status: 'completed',
            conclusion: 'failure',
            url: null,
          },
          {
            name: 'web / test',
            state: 'passed' as const,
            status: 'completed',
            conclusion: 'success',
            url: null,
          },
        ],
      };
    },
  ),
};

const logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

describe('GitHubPullRequestChecks', () => {
  it('reads the state of the head and names the failed checks, and leaves out and logs a pull request GitHub would not report', async () => {
    const read = await new GitHubPullRequestChecks(checkRuns, logger).onHeads(
      WORKSPACE,
      [RED, GONE],
    );

    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({
      pullRequest: RED,
      state: 'failing',
      failed: ['api / test'],
    });
    expect(read[0]?.failing).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      {
        workspaceId: 'ws_1',
        pullRequest: GONE.value,
        error: 'GitHub would not return acme/web#9',
      },
      'Could not read the checks on the head of a pull request',
    );
  });
});
