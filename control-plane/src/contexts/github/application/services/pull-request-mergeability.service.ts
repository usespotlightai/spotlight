import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { DeliveryOrigin } from '@github/application/services/pull-request-sync.service';
import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestVersionConflictError } from '@github/domain/exceptions/pull-request-version-conflict.error';
import type { GitHubConnectionRepository } from '@github/domain/repositories/github-connection.repository';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import { MergeabilityRead } from '@github/domain/value-objects/mergeability-read.vo';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const READ_MERGEABILITY_EVERY_MS = 30_000;

const ATTEMPTS = 3;

const BATCH = 20;

// Whether each open pull request merges into its base, read from GitHub when it opens, when its head moves and when its base moves.
export class PullRequestMergeability {
  constructor(
    private readonly pullRequests: PullRequestRepository,
    private readonly connections: GitHubConnectionRepository,
    private readonly github: Pick<PullRequestPort, 'mergeabilityOf'>,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // Calls no GitHub API: the next pass reads each open pull request of the repository.
  async baseMoved(from: DeliveryOrigin, repository: Repository): Promise<void> {
    const connected = await this.connections.connectedWorkspaceOf(
      from.installation,
    );

    if (!connected?.equals(from.workspaceId)) {
      return;
    }

    const now = this.clock.now();

    for (const each of await this.pullRequests.openIn(
      from.workspaceId,
      repository,
    )) {
      await this.changing(from.workspaceId, each.url, (known) =>
        known.baseMoved(now),
      );
    }
  }

  // Reads the pull requests whose mergeability is due. GitHub's allowance for background work running out ends the pass: they wait for its reset. A read that fails otherwise counts as unknown, so one pull request never holds up the rest.
  async readDue(): Promise<number> {
    const now = this.clock.now();
    let read = 0;

    for (const due of await this.pullRequests.withMergeabilityDueBy(
      now,
      BATCH,
    )) {
      try {
        await this.read(due, now);
        read += 1;
      } catch (error) {
        if (!(error instanceof UpstreamLimitError)) {
          this.logger.warn(
            {
              pullRequest: due.url.value,
              reason: error instanceof Error ? error.message : String(error),
            },
            'Reading whether a pull request merges failed; it is read again later',
          );
          await this.changing(due.workspaceId, due.url, (known) =>
            known.mergeabilityUnread(now),
          );
          continue;
        }

        this.logger.info(
          { pullRequest: due.url.value, until: error.resetsAt.toISOString() },
          'GitHub’s allowance for background work is spent; reading whether pull requests merge after it resets',
        );
        await this.changing(due.workspaceId, due.url, (known) =>
          known.mergeabilityHeldUntil(error.resetsAt),
        );
        return read;
      }
    }

    return read;
  }

  private async read(due: PullRequest, now: Date): Promise<void> {
    const answered = await this.github.mergeabilityOf({
      workspaceId: due.workspaceId,
      repository: due.repository,
      number: due.number,
    });

    const read = MergeabilityRead.of({
      state: answered.state,
      mergeable: answered.mergeable,
      branch: answered.branch,
      base: answered.base ?? 'its base branch',
    });

    await this.changing(due.workspaceId, due.url, (known) =>
      known.readMergeability(read, now),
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
