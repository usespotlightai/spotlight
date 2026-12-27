import type { UnlinkPatternCommand } from '@maintenance/application/commands/unlink-pattern.command';
import type { PatternLinking } from '@maintenance/application/services/pattern-linking.service';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class UnlinkPatternHandler implements CommandHandlerPort<
  UnlinkPatternCommand,
  void
> {
  constructor(
    private readonly patterns: TeamPatterns,
    private readonly linking: PatternLinking,
  ) {}

  async execute(command: UnlinkPatternCommand): Promise<void> {
    try {
      const { pattern } = await this.patterns.toChange(command, 'unlink');

      await this.linking.unlink(pattern.id);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
