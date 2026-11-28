import type { RecordRunUsage } from '@runs/application/events/handlers/record-run-usage.handler';
import type {
  DueRun,
  RunUsageWriterPort,
  UsageRecording,
} from '@runs/application/ports/run-usage-writer.port';
import {
  RunUsage,
  UnknownRunUsage,
} from '@runs/domain/value-objects/run-usage.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type {
  LogFields,
  LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const EVERY_MS = 60_000;

const AT_ONCE = 100;

const SWEPT_AT_ONCE = 1_000;

export class RecordMissingRunUsage implements PendingJobsPort {
  readonly name = 'Recording the usage of ended runs that have none';

  #checkedAt: number | null = null;

  #behind = false;

  constructor(
    private readonly usages: RunUsageWriterPort,
    private readonly recording: RecordRunUsage,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (
      !this.#behind &&
      this.#checkedAt !== null &&
      now.getTime() - this.#checkedAt < EVERY_MS
    ) {
      return;
    }

    this.#checkedAt = now.getTime();

    const noted = await this.usages.sweepEndedWithoutUsage(
      now,
      RunUsage.SWEEP_OVERLAP_MS,
      SWEPT_AT_ONCE,
    );
    const due = await this.usages.leaseDue(
      new Date(now.getTime() - RunUsage.DUE_MS),
      now,
      AT_ONCE,
    );

    for (const each of due) {
      await this.recorded(each);
    }

    this.#behind = noted === SWEPT_AT_ONCE || due.length === AT_ONCE;
  }

  private async recorded(due: DueRun): Promise<void> {
    try {
      this.noteRecording(
        due.runId,
        await this.recording.recordUsageOf(due.runId),
      );
    } catch (error) {
      if (due.attempts < RunUsage.RECORDING_ATTEMPTS) {
        this.logger.error(
          {
            err: error,
            runId: due.runId.value,
            attempts: due.attempts,
            most: RunUsage.RECORDING_ATTEMPTS,
          },
          'The usage of an ended run could not be recorded, and Spotlight tries again later',
        );

        return;
      }

      await this.recordedUnknown(due, error);
    }
  }

  private async recordedUnknown(due: DueRun, error: unknown): Promise<void> {
    const fields = {
      err: error,
      runId: due.runId.value,
      attempts: due.attempts,
      most: RunUsage.RECORDING_ATTEMPTS,
    };

    try {
      const recording = await this.recording.recordUnknownUsageOf(
        due.runId,
        'recording-failed',
      );

      if (recording === 'recorded') {
        this.logger.error(
          fields,
          'The usage of an ended run could not be recorded, so Spotlight recorded it as unknown',
        );
      }

      this.noteRecording(due.runId, recording);
    } catch (cause) {
      if (!(cause instanceof DomainError)) {
        this.logger.error(
          { ...fields, err: cause, recordingErr: error },
          'Neither the usage of an ended run nor its unknown usage could be recorded, and Spotlight tries again later',
        );

        return;
      }

      await this.recordedUnannounced(due, {
        ...fields,
        err: cause,
        recordingErr: error,
      });
    }
  }

  private async recordedUnannounced(
    due: DueRun,
    fields: LogFields,
  ): Promise<void> {
    try {
      const recording = await this.usages.recordUnannounced(
        due.runId,
        UnknownRunUsage.because('recording-failed'),
      );

      if (recording === 'recorded') {
        this.logger.error(
          fields,
          'The stored run cannot be read, so Spotlight recorded its usage as unknown without announcing it. Announce it from the admin API once the run is repaired',
        );
      }

      this.noteRecording(due.runId, recording);
    } catch (cause) {
      this.logger.error(
        { ...fields, storingErr: cause },
        'Neither the usage of an ended run nor its unknown usage could be recorded, and Spotlight tries again later',
      );
    }
  }

  private noteRecording(runId: RunId, recording: UsageRecording): void {
    if (recording === 'not-ended') {
      this.logger.warn(
        { runId: runId.value },
        'A run noted as due for its usage has not ended, so Spotlight records its usage once it ends',
      );
    }
  }
}
