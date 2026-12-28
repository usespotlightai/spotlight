import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type {
  RunUsageWriterPort,
  UsageRecording,
} from '@runs/application/ports/run-usage-writer.port';
import { RecordedRunUsage } from '@runs/domain/entities/recorded-run-usage.entity';
import type { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import type { RunEnded } from '@runs/domain/events/run-ended.event';
import type { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import type { UnknownUsageReason } from '@runs/domain/value-objects/run-usage.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class RecordRunUsage {
  constructor(
    private readonly usages: RunUsageWriterPort,
    private readonly launch: HarnessLaunchPort,
    private readonly logger: LoggerPort,
  ) {}

  async onRunEnded(
    event: RunEnded | RunExhausted | RunCancelled,
  ): Promise<void> {
    await this.recordUsageOf(event.runId);
  }

  /** Records earlier runs of the same chat or task first: a run counts its cost from where they left their sessions. */
  async recordUsageOf(runId: RunId): Promise<UsageRecording> {
    for (const earlier of await this.usages.earlierDueOf(runId)) {
      try {
        await this.recordOnly(earlier);
      } catch (error) {
        this.logger.error(
          { runId: earlier.value, before: runId.value, error },
          'Spotlight could not record the usage of an earlier run yet, so the next run may count its cost too',
        );
      }
    }

    return this.recordOnly(runId);
  }

  private recordOnly(runId: RunId): Promise<UsageRecording> {
    return this.usages.record(runId, (read) => {
      const recorded = RecordedRunUsage.of({
        run: read.run,
        readings: read.readings,
        skillHomes: this.launch.skillHomes(),
      });

      if (!recorded.usage.known) {
        this.logger.error(
          { runId: runId.value, reason: recorded.usage.reason },
          'Spotlight could not read what a run used, so its usage is unknown',
        );
      }

      return recorded;
    });
  }

  recordUnknownUsageOf(
    runId: RunId,
    reason: UnknownUsageReason,
  ): Promise<UsageRecording> {
    return this.usages.recordUnread(runId, (run) =>
      RecordedRunUsage.unknown({ run, reason }),
    );
  }
}
