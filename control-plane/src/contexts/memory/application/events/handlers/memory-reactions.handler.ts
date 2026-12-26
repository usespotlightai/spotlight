import type { ReviewsPort } from '@memory/application/ports/reviews.port';
import type { MemoryReviewRequested } from '@memory/domain/events/memory-review-requested.event';
import type { MemoryReviewResolved } from '@memory/domain/events/memory-review-resolved.event';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

/** What an apply of a memory set brought in and took out, by name. */
export interface MemorySetApplied {
  readonly id: MemorySetId;
  readonly stood: readonly string[];
  readonly gone: readonly string[];
}

export interface PullRequestSettled {
  readonly pullRequest: string;
  readonly merged: boolean;
  readonly closedAt: string | null;
}

export class MemoryReactions {
  constructor(
    private readonly reviews: ReviewsPort,
    private readonly sets: MemoryProposalSetRepository,
    private readonly memorySets: MemorySetRepository,
    private readonly retirements: MemoryRetirementRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  onReviewRequested(event: MemoryReviewRequested): Promise<void> {
    return this.reviewed(event.taskId, event.runId);
  }

  onReviewResolved(event: MemoryReviewResolved): Promise<void> {
    return this.reviewed(event.taskId, event.runId);
  }

  /**
   * A memory set of the team was created, changed or deleted: drafts again what may now have a folder to go in, or
   * waited to learn what became of the memory it forgets.
   */
  async onFoldersChanged(teamId: TeamId): Promise<void> {
    for (const set of await this.sets.waitingForFolderIn(teamId)) {
      await this.transaction.inTransaction(async () => {
        const locked = await this.sets.forTaskLocked(set.taskId);

        if (locked) {
          const next = locked.foldersChangedIn(teamId);

          if (next !== locked) {
            await this.sets.save(next);
          }
        }
      });
    }
  }

  async onApplied(event: MemorySetApplied): Promise<void> {
    const at = this.clock.now();
    const stood = event.stood.map((each) => MemoryName.of(each));

    const memorySet = await this.memorySets.withId(event.id);
    // An apply heard late may name a file that a later one brought back.
    const gone = event.gone
      .map((each) => MemoryName.of(each))
      .filter((each) => !memorySet?.standing(each));
    const source = memorySet?.source ?? null;
    const folder =
      memorySet && source
        ? { workspaceId: memorySet.workspaceId, source }
        : null;

    for (const set of await this.sets.writtenTo(event.id, folder)) {
      await this.transaction.inTransaction(async () => {
        const locked = await this.sets.forTaskLocked(set.taskId);

        if (locked) {
          const next = locked.applied({
            set: { id: event.id, source },
            stood,
            gone,
            at,
          });

          if (next !== locked) {
            await this.sets.save(next);
          }
        }
      });
    }

    for (const retirement of await this.retirements.openedFor(event.id)) {
      await this.transaction.inTransaction(async () => {
        const locked = await this.retirements.withIdLocked(retirement.id);
        const next = locked?.gone(memorySet, at);

        if (locked && next && next !== locked) {
          await this.retirements.save(next);
        }
      });
    }
  }

  async onPullRequestClosed(event: PullRequestSettled): Promise<void> {
    const url = PullRequestUrl.of(event.pullRequest);
    const at =
      event.closedAt === null ? this.clock.now() : new Date(event.closedAt);

    for (const set of await this.sets.holding(url)) {
      await this.transaction.inTransaction(async () => {
        const locked = await this.sets.forTaskLocked(set.taskId);

        if (locked) {
          const next = locked.pullRequestSettled({
            url,
            merged: event.merged,
            at,
          });

          if (next !== locked) {
            await this.sets.save(next);
          }
        }
      });
    }

    for (const retirement of await this.retirements.openedIn(url)) {
      await this.transaction.inTransaction(async () => {
        const locked = await this.retirements.withIdLocked(retirement.id);
        const next = locked?.pullRequestSettled({
          url,
          merged: event.merged,
          at,
        });

        if (locked && next && next !== locked) {
          await this.retirements.save(next);
        }
      });
    }
  }

  private reviewed(taskId: TaskId, runId: RunId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const set = await this.sets.forTaskLocked(taskId);

      await (set?.awaitsReviewIn(runId)
        ? this.reviews.reopen(taskId, runId)
        : this.reviews.resolve(taskId, runId));
    });
  }
}
