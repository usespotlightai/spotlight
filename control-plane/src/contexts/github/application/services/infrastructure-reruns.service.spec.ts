import type { CheckRunsPort } from '@github/application/ports/check-runs.port';
import { InfrastructureReruns } from '@github/application/services/infrastructure-reruns.service';
import { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const NOW = new Date('2026-12-10T09:50:00Z');

const HEAD = 'a'.repeat(40);

const opened = (): PullRequest => {
  const pullRequest = PullRequest.fromWebhook(
    WORKSPACE,
    {
      url: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
      repository: Repository.of('acme/api'),
      number: 7,
      title: 'Cap responder names',
      body: null,
      author: 'ada',
      authorIsBot: false,
      base: null,
      branch: 'cap-responder',
      size: null,
      openedAt: new Date('2026-12-10T09:00:00Z'),
      draft: false,
      markedReadyAt: null,
      markedDraftAt: null,
      state: 'open',
      closedAt: null,
      updatedAt: new Date('2026-12-10T09:00:00Z'),
      gitHubId: null,
      mergeCommit: null,
    },
    NOW,
  );

  if (!pullRequest) {
    throw new Error('A pull request opened from a webhook');
  }

  return pullRequest;
};

const RERUN = {
  suite: 42,
  runs: [7, 8],
  checks: ['api / test'],
  failedAt: new Date('2026-12-10T09:49:00Z'),
  dueAt: NOW,
};

const reruns = (
  pullRequest: PullRequest,
  over: { rerunFailedJobs?: CheckRunsPort['rerunFailedJobs'] } = {},
) => {
  let stored = pullRequest;
  const pullRequests = partial<PullRequestRepository>({
    withInfrastructureRerunsDueBy: vi.fn(async (now: Date) =>
      stored.dueReruns(now).length > 0 ? [stored] : [],
    ),
    lockedAt: vi.fn(async () => stored),
    save: vi.fn(async (saved: PullRequest) => {
      stored = saved;
    }),
  });
  const checkRuns = partial<CheckRunsPort>({
    rerunFailedJobs: vi.fn(over.rerunFailedJobs ?? (async () => {})),
  });
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };

  return {
    service: new InfrastructureReruns(
      pullRequests,
      checkRuns,
      { inTransaction: (work) => work() },
      { now: () => NOW, sleep: async () => {} },
      logger,
    ),
    checkRuns,
    logger,
    stored: () => stored,
  };
};

describe('InfrastructureReruns', () => {
  it('runs the failed jobs of each run again once due, and only once', async () => {
    const { service, checkRuns, stored } = reruns(
      opened().scheduleRerun(HEAD, RERUN),
    );

    expect(await service.rerunDue()).toBe(2);
    expect(await service.rerunDue()).toBe(0);
    expect(checkRuns.rerunFailedJobs).toHaveBeenCalledWith(
      WORKSPACE,
      Repository.of('acme/api'),
      7,
    );
    expect(checkRuns.rerunFailedJobs).toHaveBeenCalledWith(
      WORKSPACE,
      Repository.of('acme/api'),
      8,
    );
    expect(stored().dueReruns(NOW)).toEqual([]);
  });

  it('runs nothing again before it is due', async () => {
    const { service, checkRuns } = reruns(
      opened().scheduleRerun(HEAD, {
        ...RERUN,
        dueAt: new Date(NOW.getTime() + 60_000),
      }),
    );

    expect(await service.rerunDue()).toBe(0);
    expect(checkRuns.rerunFailedJobs).not.toHaveBeenCalled();
  });

  it('says the checks failed after all when GitHub refuses the rerun, as without the permission Actions: write', async () => {
    const { service, logger, stored } = reruns(
      opened().scheduleRerun(HEAD, RERUN),
      {
        rerunFailedJobs: async () => {
          throw new Error('Resource not accessible by integration');
        },
      },
    );

    expect(await service.rerunDue()).toBe(0);
    expect(await service.rerunDue()).toBe(0);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(stored().dueReruns(NOW)).toEqual([]);
    expect(stored().headChecks?.reruns).toEqual([]);
    expect(
      stored()
        .pullEvents()
        .filter((each) => each.kind === 'pull-request.checks-rerun-refused'),
    ).toEqual([expect.objectContaining({ checks: ['api / test'] })]);
  });
});
