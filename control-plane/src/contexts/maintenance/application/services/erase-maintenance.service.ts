import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import { ESTIMATED } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { LessonRepository } from '@maintenance/domain/repositories/lesson.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { RepositoryRefusalsRepository } from '@maintenance/domain/repositories/repository-refusals.repository';
import type { RunDigestRepository } from '@maintenance/domain/repositories/run-digest.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface Removable<T> {
  remove(each: T): Promise<void>;
}

const removedAll = async <T>(
  repository: Removable<T>,
  found: readonly T[],
): Promise<void> => {
  for (const each of found) {
    await repository.remove(each);
  }
};

export class EraseMaintenance {
  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly withoutRun: CorrectionsWithoutRunPort,
    private readonly patterns: PatternRepository,
    private readonly groupings: TaskGroupingRepository,
    private readonly spends: GroupingSpendRepository,
    private readonly refusals: RepositoryRefusalsRepository,
    private readonly digests: RunDigestRepository,
    private readonly lessons: LessonRepository,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  lineDeleted(lineId: LineId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      // Locked, so a pattern a background pass saves meanwhile is withdrawn as saved rather than failing the erasure.
      await this.withdrawn(await this.patterns.ofLineLocked(lineId));
      await removedAll(this.corrections, await this.corrections.ofLine(lineId));
      await this.withoutRun.remove({ lineId });
      await this.ungrouped(await this.groupings.ofLine(lineId));
    });
  }

  teamDeleted(teamId: TeamId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      await this.withdrawn(
        await this.locked(() => this.patterns.ofTeam(teamId)),
      );
      await removedAll(this.corrections, await this.corrections.ofTeam(teamId));
      await this.withoutRun.remove({ teamId });
      await removedAll(this.groupings, await this.groupings.ofTeam(teamId));
      await removedAll(this.spends, await this.spends.ofTeam(teamId));
      await removedAll(this.refusals, await this.refusals.ofTeam(teamId));
      await removedAll(this.digests, await this.digests.ofTeam(teamId));
      await removedAll(this.lessons, await this.lessons.ofTeam(teamId));
    });
  }

  workspaceDeleted(workspaceId: WorkspaceId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      await this.withdrawn(
        await this.locked(() => this.patterns.ofWorkspace(workspaceId)),
      );
      await removedAll(
        this.corrections,
        await this.corrections.ofWorkspace(workspaceId),
      );
      await this.withoutRun.remove({ workspaceId });
      await removedAll(
        this.groupings,
        await this.groupings.ofWorkspace(workspaceId),
      );
      await removedAll(this.spends, await this.spends.ofWorkspace(workspaceId));
      await removedAll(
        this.refusals,
        await this.refusals.ofWorkspace(workspaceId),
      );
      await removedAll(
        this.digests,
        await this.digests.ofWorkspace(workspaceId),
      );
      await removedAll(
        this.lessons,
        await this.lessons.ofWorkspace(workspaceId),
      );
    });
  }

  taskDeleted(taskId: TaskId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      await this.locked(async () => [
        ...(await this.patterns.allFixedIn(taskId)),
        ...(await this.patterns.allClosedIn(taskId)),
        ...(await this.patterns.cameBackAfter(taskId)),
        ...(await this.patterns.withTask(taskId)),
      ]);

      for (const filed of await this.patterns.allFixedIn(taskId)) {
        const abandoned = filed.abandoned(this.clock.now());

        if (abandoned !== filed) {
          await this.patterns.save(abandoned);
        }
      }

      for (const closed of [
        ...(await this.patterns.allClosedIn(taskId)),
        ...(await this.patterns.cameBackAfter(taskId)),
      ]) {
        await this.patterns.save(closed.closedTaskLeft());
      }

      for (const pattern of await this.patterns.withTask(taskId)) {
        await this.patterns.save(pattern.forgot(taskId, this.clock.now()));
      }

      await removedAll(this.corrections, await this.corrections.ofTask(taskId));
      await this.withoutRun.remove({ taskId });
      await removedAll(this.digests, await this.digests.ofTask(taskId));

      const grouping = await this.groupings.ofTaskLocked(taskId);

      await this.ungrouped(grouping ? [grouping] : []);
    });
  }

  // Read again once locked, so one a background pass saves meanwhile is changed as saved.
  private async locked(
    read: () => Promise<readonly Pattern[]>,
  ): Promise<readonly Pattern[]> {
    await this.patterns.lock((await read()).map((each) => each.id));

    return read();
  }

  private async withdrawn(patterns: readonly Pattern[]): Promise<void> {
    for (const pattern of patterns) {
      await this.patterns.save(pattern.withdrawn(this.clock.now()));
    }
  }

  private async ungrouped(groupings: readonly TaskGrouping[]): Promise<void> {
    for (const grouping of groupings) {
      const session = grouping.session;
      await this.groupings.ofTaskLocked(grouping.taskId);
      const holding = await this.spends.holding(grouping.teamId, session);

      if (holding) {
        await this.spends.save(holding.settled(session, ESTIMATED));
      }

      await this.groupings.remove(grouping);
    }
  }
}
