import type { PullRequestReconciliationPort } from '@github/application/ports/pull-request-reconciliation.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestVersionConflictError } from '@github/domain/exceptions/pull-request-version-conflict.error';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import { mergeOf } from '@github/domain/value-objects/pull-request-merge.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 3;

export class PullRequestReconciliation implements PullRequestReconciliationPort {
  constructor(
    private readonly pullRequests: PullRequestRepository,
    private readonly github: Pick<PullRequestPort, 'closingOf'>,
    private readonly transaction: TransactionPort,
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

    const closing = await this.github.closingOf({
      workspaceId,
      repository,
      number,
    });

    if (closing.state === 'open') {
      return false;
    }

    const merge = mergeOf(closing.state === 'merged', closing.mergeCommit);

    // GitHub reports a merge without its commit only for a moment; the next check reads it.
    if (merge.outcome === 'unproven') {
      return false;
    }

    const applied = await this.changing(workspaceId, pullRequest, (known) =>
      known.closedUnreported({
        repository,
        gitHubId: closing.gitHubId,
        merge: merge.outcome === 'merged' ? merge.merge : null,
        closedAt: closing.closedAt,
      }),
    );

    if (applied) {
      this.logger.warn(
        {
          workspaceId: workspaceId.value,
          pullRequest: pullRequest.value,
          state: closing.state,
        },
        'Applied a pull request close whose webhook never came',
      );
    }

    return applied;
  }

  private async changing(
    workspaceId: WorkspaceId,
    url: PullRequestUrl,
    change: (pullRequest: PullRequest) => PullRequest,
  ): Promise<boolean> {
    for (let left = ATTEMPTS; ; left -= 1) {
      try {
        return await this.transaction.inTransaction(async () => {
          const locked = await this.pullRequests.lockedAt(workspaceId, url);

          if (!locked) {
            return false;
          }

          const changed = change(locked);

          if (changed === locked) {
            return false;
          }

          await this.pullRequests.save(changed);

          return true;
        });
      } catch (error) {
        if (!(error instanceof PullRequestVersionConflictError) || left <= 1) {
          throw error;
        }
      }
    }
  }
}
