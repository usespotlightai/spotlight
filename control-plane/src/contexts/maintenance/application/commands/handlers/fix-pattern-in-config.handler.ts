import type { FixPatternInConfigCommand } from '@maintenance/application/commands/fix-pattern-in-config.command';
import type { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class FixPatternInConfigHandler implements CommandHandlerPort<
  FixPatternInConfigCommand,
  void
> {
  constructor(
    private readonly seen: TeamPatterns,
    private readonly configs: StationConfigChecks,
    private readonly patterns: PatternRepository,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: FixPatternInConfigCommand): Promise<void> {
    try {
      const { viewer, pattern } = await this.seen.seen(command);
      const now = this.clock.now();

      pattern.ensureFileable(now);

      await this.patterns.save(
        pattern.fixedInConfig(
          viewer.by,
          await this.configs.handFixAppliedAt(pattern, now),
          now,
        ),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
