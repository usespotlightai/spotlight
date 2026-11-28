import type { AnnounceRunUsageCommand } from '@runs/application/commands/run-usage-announcement.commands';
import type { RunUsageAnnouncementDto } from '@runs/application/dto/run-usage-announcement.dto';
import type { RunUsageWriterPort } from '@runs/application/ports/run-usage-writer.port';
import { RecordedRunUsage } from '@runs/domain/entities/recorded-run-usage.entity';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// The caller authorises the operator of the deployment. This handler does no permission check.
export class AnnounceRunUsageHandler implements CommandHandlerPort<
  AnnounceRunUsageCommand,
  RunUsageAnnouncementDto
> {
  constructor(
    private readonly usages: RunUsageWriterPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(
    command: AnnounceRunUsageCommand,
  ): Promise<RunUsageAnnouncementDto> {
    try {
      const page = await this.usages.recordedSince(
        command.since,
        command.after,
        command.limit,
      );
      let announced = 0;

      for (const runId of page.runs) {
        announced += (await this.announced(runId)) ? 1 : 0;
      }

      return { announced, next: page.next };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async announced(runId: RunId): Promise<boolean> {
    try {
      return await this.usages.announce(runId, ({ run, usage }) =>
        RecordedRunUsage.rehydrate(run, usage),
      );
    } catch (error) {
      if (!(error instanceof DomainError)) {
        throw error;
      }

      this.logger.error(
        { err: error, runId: runId.value },
        'The stored run cannot be read, so Spotlight does not announce its usage. Announce it again once the run is repaired',
      );

      return false;
    }
  }
}
