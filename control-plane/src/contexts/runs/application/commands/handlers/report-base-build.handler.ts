import type { BaseBuildsPort } from '@runners/application/ports/base-builds.port';
import type { RunnerAuthenticatorPort } from '@runners/application/ports/runner-authenticator.port';
import type { ReportBaseBuildCommand } from '@runs/application/commands/base-build.commands';
import type { FoundBaseBuildDto } from '@runs/application/dto/base-build.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class ReportBaseBuildHandler implements CommandHandlerPort<
  ReportBaseBuildCommand,
  FoundBaseBuildDto
> {
  constructor(
    private readonly authenticator: RunnerAuthenticatorPort,
    private readonly builds: BaseBuildsPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: ReportBaseBuildCommand): Promise<FoundBaseBuildDto> {
    try {
      const authenticated = await this.authenticator.authenticate(
        command.credential,
      );

      if (!authenticated) {
        return { outcome: 'unauthorized' };
      }

      const build = await this.builds.report(
        command.buildId,
        authenticated.source,
        command.hostId,
        {
          outcome: command.outcome,
          error: command.error,
          timings: command.timings,
        },
        this.clock.now(),
      );

      return build ? { outcome: 'found', build } : { outcome: 'unknown' };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
