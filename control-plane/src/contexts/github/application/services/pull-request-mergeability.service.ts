import { MergeabilityUnknownError } from '@github/application/errors/mergeability-unknown.error';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { DeliveryOrigin } from '@github/application/services/pull-request-sync.service';
import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import type { PullRequestBaseMoved } from '@github/domain/events/pull-request-base-moved.event';
import type { PullRequestPushed } from '@github/domain/events/pull-request-pushed.event';
import { PullRequestVersionConflictError } from '@github/domain/exceptions/pull-request-version-conflict.error';
import type { GitHubConnectionRepository } from '@github/domain/repositories/github-connection.repository';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import { MergeabilityRead } from '@github/domain/value-objects/mergeability-read.vo';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 3;

export class PullRequestMergeability {
  constructor(
    private readonly pullRequests: PullRequestRepository,
    private readonly connections: GitHubConnectionRepository,
    private readonly github: Pick<PullRequestPort, 'mergeabilityOf'>,
    private readonly transaction: TransactionPort,
  ) {}

  // Calls no GitHub API: the subscriber of each base move reads the mergeability, apart from the delivery.
  async baseMoved(
    from: DeliveryOrigin,
    repository: Repository,
    base: string,
  ): Promise<void> {
    const connected = await this.connections.connectedWorkspaceOf(
      from.installation,
    );

    if (!connected?.equals(from.workspaceId)) {
      return;
    }

    for (const each of await this.pullRequests.openIn(
      from.workspaceId,
      repository,
    )) {
      await this.changing(from.workspaceId, each.url, (known) =>
        known.baseMoved(base),
      );
    }
  }

  async check(moved: PullRequestBaseMoved): Promise<void> {
    await this.read(moved, moved.number, moved.base);
  }

  // Reads it after a push too, so a head that merges cleanly when pushed is known as clean before the base moves.
  async pushed(pushed: PullRequestPushed): Promise<void> {
    const number = pushed.pullRequest.number;

    if (number !== null) {
      await this.read(pushed, number, null);
    }
  }

  private async read(
    at: {
      readonly workspaceId: WorkspaceId;
      readonly pullRequest: PullRequestUrl;
      readonly repository: Repository;
    },
    number: number,
    base: string | null,
  ): Promise<void> {
    const answered = await this.github.mergeabilityOf({
      workspaceId: at.workspaceId,
      repository: at.repository,
      number,
    });
    const named = answered.base ?? base;

    if (named === null) {
      throw new MergeabilityUnknownError(at.pullRequest.value);
    }

    const read = MergeabilityRead.of({
      state: answered.state,
      mergeable: answered.mergeable,
      branch: answered.branch,
      base: named,
      head: answered.head,
    });

    if (read.pending) {
      throw new MergeabilityUnknownError(at.pullRequest.value);
    }

    await this.changing(at.workspaceId, at.pullRequest, (known) =>
      known.readMergeability(read),
    );
  }

  private async changing(
    workspaceId: WorkspaceId,
    url: PullRequestUrl,
    change: (pullRequest: PullRequest) => PullRequest,
  ): Promise<void> {
    for (let left = ATTEMPTS; ; left -= 1) {
      try {
        await this.transaction.inTransaction(async () => {
          const locked = await this.pullRequests.lockedAt(workspaceId, url);

          if (!locked) {
            return;
          }

          const changed = change(locked);

          if (changed !== locked) {
            await this.pullRequests.save(changed);
          }
        });
        return;
      } catch (error) {
        if (!(error instanceof PullRequestVersionConflictError) || left <= 1) {
          throw error;
        }
      }
    }
  }
}
