import type { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { MemoryPullRequestsPort } from '@memory/application/ports/memory-pull-requests.port';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CHECK_EVERY_MS = 60 * 60_000;

interface Known {
  readonly workspaceId: WorkspaceId;
  readonly repository: Repository;
  readonly number: number;
  readonly url: PullRequestUrl;
}

/**
 * The slow way back for memory pull requests. Asks the code host about each one Spotlight still knows as open, and
 * settles one that merged or closed when its webhook never came. Drafts again each proposal set whose drafting gave
 * up: a repository it could not write to, a pull request still to close, or a deleted task's set still to go.
 */
export class CheckMemoryPullRequests {
  constructor(
    private readonly sets: MemoryProposalSetRepository,
    private readonly retirements: MemoryRetirementRepository,
    private readonly pullRequests: MemoryPullRequestsPort,
    private readonly reactions: MemoryReactions,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  async check(): Promise<void> {
    await this.revived();
    await this.settled();
  }

  private async revived(): Promise<void> {
    for (const set of await this.sets.stalled()) {
      try {
        await this.transaction.inTransaction(async () => {
          const locked = await this.sets.forTaskLocked(set.taskId);

          if (locked?.stalled) {
            await this.sets.save(locked.revive());
          }
        });
      } catch (error) {
        this.logger.error(
          { taskId: set.taskId.value, err: error },
          'Drafting a memory proposal set again failed',
        );
      }
    }
  }

  private async settled(): Promise<void> {
    const known: Known[] = [
      ...(await this.sets.withOpenPullRequests()).flatMap((set) =>
        set.pullRequests.open.map((each) => ({
          workspaceId: set.workspaceId,
          ...each,
        })),
      ),
      ...(await this.retirements.opened()).flatMap((retirement) =>
        retirement.pullRequest
          ? [
              {
                workspaceId: retirement.workspaceId,
                repository: retirement.repository,
                ...retirement.pullRequest,
              },
            ]
          : [],
      ),
    ];

    for (const each of known) {
      await this.checked(each);
    }
  }

  private async checked(known: Known): Promise<void> {
    try {
      const state = await this.pullRequests.stateOf(
        known.workspaceId,
        known.repository,
        known.number,
      );

      if (state !== 'open') {
        await this.reactions.onPullRequestClosed({
          pullRequest: known.url.value,
          merged: state === 'merged',
          closedAt: null,
        });
      }
    } catch (error) {
      this.logger.error(
        { pullRequest: known.url.value, err: error },
        'Checking a memory pull request on the code host failed',
      );
    }
  }
}
