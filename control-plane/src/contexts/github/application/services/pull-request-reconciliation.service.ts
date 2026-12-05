import type { PullRequestReconciliationPort } from '@github/application/ports/pull-request-reconciliation.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import {
  PullRequest,
  type PullRequestClosing,
  type PullRequestSnapshot,
} from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestVersionConflictError } from '@github/domain/exceptions/pull-request-version-conflict.error';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import { mergeOf } from '@github/domain/value-objects/pull-request-merge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 3;

type Applied = 'closed' | 'taken-in' | null;

// GitHub reports a merge without its commit only for a moment; the next check reads it.
const closingOf = (
  snapshot: PullRequestSnapshot,
): PullRequestClosing | null | 'unproven' => {
  if (snapshot.state === 'open') {
    return null;
  }

  const merge = mergeOf(snapshot.state === 'merged', snapshot.mergeCommit);

  if (merge.outcome === 'unproven') {
    return 'unproven';
  }

  return {
    repository: snapshot.repository,
    gitHubId: snapshot.gitHubId,
    merge: merge.outcome === 'merged' ? merge.merge : null,
    closedAt: snapshot.closedAt,
  };
};

export class PullRequestReconciliation implements PullRequestReconciliationPort {
  constructor(
    private readonly pullRequests: PullRequestRepository,
    private readonly github: Pick<
      PullRequestPort,
      'snapshotOf' | 'newestFromBranch'
    >,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async reconcile(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<boolean> {
    const { repository, number } = pullRequest;

    if (!repository || number === null) {
      return false;
    }

    const snapshot = await this.github.snapshotOf({
      workspaceId,
      repository,
      number,
    });

    return (
      snapshot !== null && this.applied(workspaceId, pullRequest, snapshot)
    );
  }

  async newestFromBranch(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<PullRequestUrl | null> {
    return (
      (await this.github.newestFromBranch(workspaceId, repository, branch))
        ?.url ?? null
    );
  }

  private async applied(
    workspaceId: WorkspaceId,
    url: PullRequestUrl,
    snapshot: PullRequestSnapshot,
  ): Promise<boolean> {
    const closing = closingOf(snapshot);

    if (closing === 'unproven') {
      return false;
    }

    const applied = await this.changing(async () => {
      const known = await this.pullRequests.lockedAt(workspaceId, url);

      if (known) {
        const closed = closing ? known.reconcileClose(closing) : known;

        if (closed === known) {
          return null;
        }

        await this.pullRequests.save(closed);

        return 'closed';
      }

      const taken = PullRequest.fromReconciliation(
        workspaceId,
        snapshot,
        closing,
        this.clock.now(),
      );

      if (!taken) {
        return null;
      }

      await this.pullRequests.add(taken);

      return 'taken-in';
    });

    if (applied) {
      this.logger.warn(
        {
          workspaceId: workspaceId.value,
          pullRequest: url.value,
          state: snapshot.state,
        },
        applied === 'closed'
          ? 'Applied a pull request close whose webhook never came'
          : 'Took in a pull request whose webhooks never came',
      );
    }

    return applied !== null;
  }

  private async changing(change: () => Promise<Applied>): Promise<Applied> {
    for (let left = ATTEMPTS; ; left -= 1) {
      try {
        return await this.transaction.inTransaction(change);
      } catch (error) {
        if (!(error instanceof PullRequestVersionConflictError) || left <= 1) {
          throw error;
        }
      }
    }
  }
}
