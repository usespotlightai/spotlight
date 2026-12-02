import type { GroupingSpendDto } from '@maintenance/application/dto/maintenance.dto';
import type { ReadGroupingSpendQuery } from '@maintenance/application/queries/read-grouping-spend.query';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import {
  MONTHLY_GROUPING_CAP_USD,
  monthOf,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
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
    private readonly clock: ClockPort,
  ) {}

  async execute(query: ReadGroupingSpendQuery): Promise<GroupingSpendDto> {
    try {
      const teamId = TeamId.of(query.teamId);
      await this.access.forTeam(teamId, UserId.of(query.viewerId));
      const month = monthOf(this.clock.now());
      const spend = await this.spends.of(teamId, month);

      return {
        month,
        spentUsd: spend?.spentUsd ?? 0,
        unpriced: spend?.unpriced ?? 0,
        estimated: spend?.estimated ?? 0,
        capUsd: MONTHLY_GROUPING_CAP_USD,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
