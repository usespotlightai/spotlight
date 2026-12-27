import type { FilePatternCommand } from '@maintenance/application/commands/file-pattern.command';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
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
  ) {}

  async execute(command: FilePatternCommand): Promise<void> {
    try {
      const { viewer, pattern } = await this.patterns.toChange(command, 'file');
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
