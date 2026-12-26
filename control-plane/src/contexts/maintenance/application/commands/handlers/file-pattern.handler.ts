import type { FilePatternCommand } from '@maintenance/application/commands/file-pattern.command';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { FilingNotAllowedError } from '@maintenance/domain/exceptions/filing-not-allowed.error';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class FilePatternHandler implements CommandHandlerPort<
  FilePatternCommand,
  void
> {
  constructor(
    private readonly patterns: TeamPatterns,
    private readonly filing: PatternFiling,
    private readonly access: MaintenanceAccess,
  ) {}

  async execute(command: FilePatternCommand): Promise<void> {
    try {
      const { viewer, pattern } = await this.patterns.seen(command);

      if (!(await this.access.mayFile(pattern.teamId, viewer.by))) {
        throw new FilingNotAllowedError();
      }

      const { task } = command;

      await this.filing.file(pattern.id, viewer.by, {
        title: task.title,
        description: task.description,
        stationId:
          task.stationId === null ? null : StationId.of(task.stationId),
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
