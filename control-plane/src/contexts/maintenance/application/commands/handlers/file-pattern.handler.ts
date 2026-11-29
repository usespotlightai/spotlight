import type { FilePatternCommand } from '@maintenance/application/commands/file-pattern.command';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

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
      const { viewer, pattern } = await this.patterns.seen(command);

      await this.filing.file(pattern.id, viewer.by);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
