import type {
  PullRequestStatusDto,
  PullRequestPort,
} from '@github/application/ports/pull-request.port';
import { PullRequestReconciliation } from '@github/application/services/pull-request-reconciliation.service';
import { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestClosed } from '@github/domain/events/pull-request-closed.event';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const REPOSITORY = Repository.of('acme/api');
const URL_66 = PullRequestUrl.of('https://github.com/acme/api/pull/66');
const NOW = new Date('2026-11-30T23:00:00Z');
const MERGED_AT = new Date('2026-11-30T22:59:00Z');
const COMMIT = 'a'.repeat(40);

const open = (): PullRequest => {
  const first = PullRequest.fromWebhook(
    WORKSPACE,
    {
      url: URL_66,
      repository: REPOSITORY,
      number: 66,
      title: 'CLI 4/8',
      body: null,
      author: 'spotlight[bot]',
      authorIsBot: true,
      branch: 'spotlight/task_66',
      size: null,
      openedAt: new Date('2026-11-30T22:00:00Z'),
      draft: false,
      markedReadyAt: null,
      markedDraftAt: null,
      state: 'open',
      closedAt: null,
      updatedAt: null,
      gitHubId: null,
      mergeCommit: null,
    },
    NOW,
  );

  if (!first) {
    throw new Error('Expected a pull request');
  }

  first.pullEvents();

  return first;
};

const reconciling = (
  answer: PullRequestStatusDto,
  stored: PullRequest | null = open(),
) => {
  const saved: PullRequest[] = [];
  const statusOf = vi.fn(async () => answer);
  const service = new PullRequestReconciliation(
    partial<PullRequestRepository>({
      lockedAt: async () => stored,
      save: async (each: PullRequest) => {
        saved.push(each);
      },
    }),
    partial<PullRequestPort>({ statusOf }),
    { inTransaction: async (work) => work() } satisfies TransactionPort,
    partial<LoggerPort>({ warn: vi.fn() }),
  );

  return { service, saved, statusOf };
};

describe('PullRequestReconciliation', () => {
  it('applies a merge that GitHub never sent the webhook of, as found by asking', async () => {
    const { service, saved, statusOf } = reconciling({
      state: 'merged',
      head: null,
      gitHubId: 6606,
      mergeCommit: COMMIT,
      closedAt: MERGED_AT,
    });

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(true);
    expect(statusOf).toHaveBeenCalledWith({
      workspaceId: WORKSPACE,
      repository: REPOSITORY,
      number: 66,
    });
    expect(saved.map((each) => each.state)).toEqual(['merged']);
    const said = saved[0]?.pullEvents() ?? [];

    expect(said[said.length - 1]).toEqual(
      new PullRequestClosed(
        WORKSPACE,
        URL_66,
        REPOSITORY,
        6606,
        { commit: COMMIT },
        MERGED_AT,
        true,
      ),
    );
  });

  it('changes nothing while GitHub says it is still open', async () => {
    const { service, saved } = reconciling({
      state: 'open',
      head: null,
      gitHubId: 6606,
      mergeCommit: null,
      closedAt: null,
    });

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(false);
    expect(saved).toEqual([]);
  });

  it('waits for a merge whose commit GitHub does not name yet', async () => {
    const { service, saved } = reconciling({
      state: 'merged',
      head: null,
      gitHubId: 6606,
      mergeCommit: null,
      closedAt: MERGED_AT,
    });

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(false);
    expect(saved).toEqual([]);
  });

  it('applies nothing to a pull request Spotlight does not hold', async () => {
    const { service, saved } = reconciling(
      {
        state: 'closed',
        head: null,
        gitHubId: 6606,
        mergeCommit: null,
        closedAt: MERGED_AT,
      },
      null,
    );

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(false);
    expect(saved).toEqual([]);
  });
});
