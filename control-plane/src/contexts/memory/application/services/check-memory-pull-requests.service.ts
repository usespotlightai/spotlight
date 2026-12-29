import type { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { MemoryPullRequestsPort } from '@memory/application/ports/memory-pull-requests.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import {
  memoryRetirementBranch,
  memoryRetirementMark,
} from '@memory/application/rendering/memory-commit-marks';
import {
  memoryRetirementClosedComment,
  memoryRetirementLeftComment,
} from '@memory/application/rendering/memory-retirement.text';
import type {
  MemoryChange,
  MemoryRetirement,
} from '@memory/domain/aggregates/memory-retirement.aggregate';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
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
 *
 * Closes the pull request that retires a memory the team rewrote, moved or removed since: what was found is not about
 * the new text, or it deletes a file that is not there. One a person pushed to stays open, and Spotlight follows it no
 * more.
 */
export class CheckMemoryPullRequests {
  constructor(
    private readonly sets: MemoryProposalSetRepository,
    private readonly retirements: MemoryRetirementRepository,
    private readonly memorySets: MemorySetRepository,
    private readonly memories: StandingMemoriesPort,
    private readonly pullRequests: MemoryPullRequestsPort,
    private readonly reactions: MemoryReactions,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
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
    const known: Known[] = (await this.sets.withOpenPullRequests()).flatMap(
      (set) =>
        set.pullRequests.open.map((each) => ({
          workspaceId: set.workspaceId,
          ...each,
        })),
    );

    for (const each of known) {
      await this.checked(each);
    }

    for (const retirement of await this.retirements.opened()) {
      if (retirement.pullRequest) {
        const { workspaceId, repository, pullRequest } = retirement;
        const hosted = { workspaceId, repository, ...pullRequest };

        await this.checked(hosted, () => this.outdated(retirement, hosted));
      }
    }
  }

  private async checked(
    known: Known,
    whileOpen: () => Promise<void> = async () => undefined,
  ): Promise<void> {
    try {
      const state = await this.pullRequests.stateOf(
        known.workspaceId,
        known.repository,
        known.number,
      );

      if (state === 'open') {
        await whileOpen();
      } else {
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

  private async outdated(
    retirement: MemoryRetirement,
    { workspaceId, repository, number, url }: Known,
  ): Promise<void> {
    const change = await this.changeOf(retirement);

    if (change === null) {
      return;
    }

    const held = await this.pullRequests.heldByAPerson(
      workspaceId,
      repository,
      memoryRetirementBranch(retirement.id),
      memoryRetirementMark(retirement.id),
    );

    // Settled before the comment, so that no later check comments again.
    if (!held) {
      await this.pullRequests.close(workspaceId, repository, number);
      await this.reactions.onPullRequestClosed({
        pullRequest: url.value,
        merged: false,
        closedAt: null,
      });
    } else if (!(await this.leftToTheTeam(retirement, change))) {
      return;
    }

    try {
      await this.pullRequests.comment(
        workspaceId,
        repository,
        number,
        held
          ? memoryRetirementLeftComment(retirement, change)
          : memoryRetirementClosedComment(retirement, change),
      );
    } catch (error) {
      this.logger.error(
        { pullRequest: url.value, err: error },
        'Saying why a memory pull request ended failed',
      );
    }
  }

  /** Whether this check is the one that let go of it: another, or the team, may have settled it meanwhile. */
  private leftToTheTeam(
    { id }: MemoryRetirement,
    change: MemoryChange,
  ): Promise<boolean> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.retirements.withIdLocked(id);
      const left = locked?.leftToTheTeam(change, this.clock.now());

      if (!left || left === locked) {
        return false;
      }

      await this.retirements.save(left);

      return true;
    });
  }

  /** What the team did to the memory, as the last apply left it. */
  private async changeOf(
    retirement: MemoryRetirement,
  ): Promise<MemoryChange | null> {
    const set = await this.memorySets.withId(retirement.setId);
    const found = firstOf(
      await this.memories.withRevisions([retirement.revisionId]),
    );

    return retirement.changedIn(set, found?.digest ?? null);
  }
}
