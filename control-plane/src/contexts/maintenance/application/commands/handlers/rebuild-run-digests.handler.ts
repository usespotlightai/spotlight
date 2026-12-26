import type { RebuildRunDigestsCommand } from '@maintenance/application/commands/rebuild-run-digests.command';
import type { RunDigestsRebuildDto } from '@maintenance/application/dto/maintenance.dto';
import type { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

// The caller authorises the operator of the deployment. This handler does no permission check.
export class RebuildRunDigestsHandler implements CommandHandlerPort<
  RebuildRunDigestsCommand,
  RunDigestsRebuildDto
> {
  constructor(private readonly digesting: DigestRuns) {}

  async execute(
    command: RebuildRunDigestsCommand,
  ): Promise<RunDigestsRebuildDto> {
    try {
      const page = await this.digesting.page({
        after: command.after,
        limit: command.limit,
      });

      return { ...page, failed: page.failed.length };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
