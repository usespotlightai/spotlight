import type { SweepLineUsageCommand } from '@maintenance/application/commands/sweep-line-usage.command';
import type { UsageSweepDto } from '@maintenance/application/dto/maintenance.dto';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { UsageDetectionSchedules } from '@maintenance/application/services/usage-detection-schedules.service';
import { NotOnTeamError } from '@maintenance/domain/exceptions/not-on-team.error';
import { UnknownLineError } from '@maintenance/domain/exceptions/unknown-line.error';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class SweepLineUsageHandler implements CommandHandlerPort<
  SweepLineUsageCommand,
  UsageSweepDto
> {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly lines: LinesPort,
    private readonly schedules: UsageDetectionSchedules,
  ) {}

  async execute(command: SweepLineUsageCommand): Promise<UsageSweepDto> {
    try {
      const line = await this.lines.line(LineId.of(command.lineId));
      const { asker } = command;

      if (asker) {
        const teamId = TeamId.of(asker.teamId);
        const viewer = await this.access.forTeam(
          teamId,
          UserId.of(asker.viewerId),
        );

        if (
          !line?.teamId.equals(teamId) ||
          !line.workspaceId.equals(viewer.workspaceId)
        ) {
          throw new NotOnTeamError(asker.teamId);
        }

        await this.access.demand(teamId, viewer.by, 'sweep');
      } else if (!line) {
        throw new UnknownLineError(command.lineId);
      }

      const schedule = await this.schedules.sweepAsked(
        LineId.of(command.lineId),
      );

      return {
        lineId: command.lineId,
        sweepDueAt: schedule.sweepDueAt.toISOString(),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
