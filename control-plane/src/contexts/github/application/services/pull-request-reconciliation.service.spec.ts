import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import { PullRequestReconciliation } from '@github/application/services/pull-request-reconciliation.service';
import {
  PullRequest,
  type PullRequestSnapshot,
} from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestClosed } from '@github/domain/events/pull-request-closed.event';
import { PullRequestVersionConflictError } from '@github/domain/exceptions/pull-request-version-conflict.error';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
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

const onGitHub = (
  over: Partial<PullRequestSnapshot> = {},
): PullRequestSnapshot => ({
  url: URL_66,
  repository: REPOSITORY,
  number: 66,
  title: 'CLI 4/8',
  body: null,
  author: 'spotlight[bot]',
  authorIsBot: true,
  base: null,
  branch: 'spotlight/task_66',
  size: null,
  openedAt: new Date('2026-11-30T22:00:00Z'),
  draft: false,
  markedReadyAt: null,
  markedDraftAt: null,
  state: 'open',
  closedAt: null,
  updatedAt: null,
  gitHubId: 6606,
  mergeCommit: null,
  ...over,
});

const merged = onGitHub({
  state: 'merged',
  closedAt: MERGED_AT,
  mergeCommit: COMMIT,
});

const open = (): PullRequest => {
  const first = PullRequest.fromWebhook(
    WORKSPACE,
    onGitHub({ gitHubId: null }),
    NOW,
  );

  if (!first) {
    throw new Error('Expected a pull request');
  }

  first.pullEvents();

  return first;
};

const reconciling = (
  answer: PullRequestSnapshot | null,
  held: () => PullRequest | null = open,
  fromBranch: PullRequestSnapshot | null = null,
  adding: ((each: PullRequest) => Promise<void>) | null = null,
) => {
  const saved: PullRequest[] = [];
  const added: PullRequest[] = [];
  const snapshotOf = vi.fn(async () => answer);
  const service = new PullRequestReconciliation(
    partial<PullRequestRepository>({
      lockedAt: async () => held(),
      numbered: async () => held(),
      save: async (each: PullRequest) => {
        saved.push(each);
      },
      add:
        adding ??
        (async (each: PullRequest) => {
          added.push(each);
        }),
    }),
    partial<PullRequestPort>({
      snapshotOf,
      newestFromBranch: async () => fromBranch,
    }),
    { inTransaction: async (work) => work() } satisfies TransactionPort,
    partial<ClockPort>({ now: () => NOW }),
    partial<LoggerPort>({ warn: vi.fn() }),
  );

  return { service, saved, added, snapshotOf };
};

const reconciledMerge = new PullRequestClosed(
  WORKSPACE,
  URL_66,
  REPOSITORY,
  6606,
  { commit: COMMIT },
  MERGED_AT,
  MERGED_AT,
  true,
);

describe('PullRequestReconciliation', () => {
  it('applies a merge that GitHub never sent the webhook of, as found by asking', async () => {
    const { service, saved, snapshotOf } = reconciling(merged);

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(true);
    expect(snapshotOf).toHaveBeenCalledWith({
      workspaceId: WORKSPACE,
      repository: REPOSITORY,
      number: 66,
    });
    expect(saved.map((each) => each.state)).toEqual(['merged']);
    const said = saved[0]?.pullEvents() ?? [];

    expect(said[said.length - 1]).toEqual(reconciledMerge);
  });

  it('changes nothing while GitHub says it is still open', async () => {
    const { service, saved, added } = reconciling(onGitHub());

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(false);
    expect(saved).toEqual([]);
    expect(added).toEqual([]);
  });

  it('waits for a merge whose commit GitHub does not name yet', async () => {
    const { service, saved, added } = reconciling(
      onGitHub({ state: 'merged', closedAt: MERGED_AT }),
      () => null,
    );

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(false);
    expect(saved).toEqual([]);
    expect(added).toEqual([]);
  });

  it('takes in a merged pull request Spotlight never heard of as opened, then closed by reconciling', async () => {
    const { service, saved, added } = reconciling(merged, () => null);

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(true);
    expect(saved).toEqual([]);
    expect(added.map((each) => each.state)).toEqual(['merged']);
    const said = added[0]?.pullEvents() ?? [];

    expect(said.map((each) => each.kind)).toEqual([
      'pull-request.updated',
      'pull-request.closed',
    ]);
    expect(said[1]).toEqual(reconciledMerge);
  });

  it('takes in an open pull request Spotlight never heard of', async () => {
    const { service, added } = reconciling(onGitHub(), () => null);

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(true);
    expect(added.map((each) => each.state)).toEqual(['open']);
    expect(added[0]?.pullEvents().map((each) => each.kind)).toEqual([
      'pull-request.updated',
    ]);
  });

  it('closes the pull request its late webhook took in first, so the close is applied once', async () => {
    const arrived = open();
    let reads = 0;
    const add = vi.fn(async () => {
      throw new PullRequestVersionConflictError(URL_66.value);
    });
    const { service, saved, added } = reconciling(
      merged,
      () => (reads++ === 0 ? null : arrived),
      null,
      add,
    );

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(true);
    expect(add).toHaveBeenCalledTimes(1);
    expect(added).toEqual([]);
    expect(saved.map((each) => each.state)).toEqual(['merged']);
  });

  it('applies nothing to a pull request already closed', async () => {
    const closed = open().reconcileClose({
      repository: REPOSITORY,
      gitHubId: 6606,
      merge: { commit: COMMIT },
      closedAt: MERGED_AT,
    });
    closed.pullEvents();
    const { service, saved, added } = reconciling(merged, () => closed);

    expect(await service.reconcile(WORKSPACE, URL_66)).toBe(false);
    expect(saved).toEqual([]);
    expect(added).toEqual([]);
  });

  it('names the pull request last opened from a branch, without taking it in', async () => {
    const { service, added } = reconciling(null, () => null, merged);

    expect(
      (
        await service.newestFromBranch(
          WORKSPACE,
          REPOSITORY,
          'spotlight/task_66',
        )
      )?.value,
    ).toBe(URL_66.value);
    expect(added).toEqual([]);
  });

  it('names nothing from a branch whose pull request Spotlight already holds, as its webhooks linked it', async () => {
    const { service } = reconciling(null, open, merged);

    expect(
      await service.newestFromBranch(
        WORKSPACE,
        REPOSITORY,
        'spotlight/task_66',
      ),
    ).toBeNull();
  });

  it('names nothing when GitHub lists no pull request from the branch', async () => {
    const { service } = reconciling(null, () => null, null);

    expect(
      await service.newestFromBranch(
        WORKSPACE,
        REPOSITORY,
        'spotlight/task_66',
      ),
    ).toBeNull();
  });
});
