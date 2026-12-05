import type { GroupingSpendDto } from '@maintenance/application/dto/maintenance.dto';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { ReadGroupingSpendQuery } from '@maintenance/application/queries/read-grouping-spend.query';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import {
  groupingCapOf,
  monthOf,
  nextMonthStart,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ReadGroupingSpendHandler implements QueryHandlerPort<
  ReadGroupingSpendQuery,
  GroupingSpendDto
> {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly spends: GroupingSpendRepository,
    private readonly groupings: TaskGroupingRepository,
    private readonly lines: LinesPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(query: ReadGroupingSpendQuery): Promise<GroupingSpendDto> {
    try {
      const teamId = TeamId.of(query.teamId);
      await this.access.forTeam(teamId, UserId.of(query.viewerId));
      const now = this.clock.now();
      const month = monthOf(now);
      const spend = await this.spends.of(teamId, month);
      const lines = await this.lines.countOfTeam(teamId);
      const capUsd = groupingCapOf(lines);
      // Only the spent cap holds a task past the month; other waits are minutes.
      const next = nextMonthStart(now);
      const heldTasks = spend?.spent(capUsd)
        ? await this.groupings.heldFrom(teamId, next)
        : 0;

      return {
        month,
        spentUsd: spend?.spentUsd ?? 0,
        unpriced: spend?.unpriced ?? 0,
        estimated: spend?.estimated ?? 0,
        capUsd,
        lines,
        heldTasks,
        heldUntil: heldTasks > 0 ? next.toISOString() : null,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
