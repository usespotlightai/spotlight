import type { DismissPatternCommand } from '@maintenance/application/commands/dismiss-pattern.command';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class DismissPatternHandler implements CommandHandlerPort<
  DismissPatternCommand,
  void
> {
  constructor(
    private readonly seen: TeamPatterns,
    private readonly patterns: PatternRepository,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: DismissPatternCommand): Promise<void> {
    try {
      const { viewer, pattern } = await this.seen.seen(command);

      await this.patterns.save(
        pattern.dismissed(viewer.by, this.clock.now(), command.reason),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
