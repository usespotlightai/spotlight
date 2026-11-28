import type { ConfigChangeOutcomes } from '@insights/application/services/config-change-outcomes.service';
import type { ConfigChangeOutcomeRepository } from '@insights/domain/repositories/config-change-outcome.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';

const REMEASURED_AT_ONCE = 20;

const RETRY_AFTER_MS = 10 * 60_000;

export class RemeasureConfigChangeOutcomes implements PendingJobsPort {
  readonly name = 'Measuring config change outcomes again after a label wait';

  readonly #failedAt = new Map<string, number>();

  constructor(
    private readonly outcomes: ConfigChangeOutcomeRepository,
    private readonly measuring: ConfigChangeOutcomes,
    private readonly clock: ClockPort,
    private readonly reports: ErrorReportsPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now().getTime();
    const due = await this.outcomes.dueRemeasures(
      new Date(now),
      REMEASURED_AT_ONCE + this.#failedAt.size,
    );

    for (const outcomeId of due) {
      const failedAt = this.#failedAt.get(outcomeId.value);

      if (failedAt !== undefined && now - failedAt < RETRY_AFTER_MS) {
        continue;
      }

      try {
        await this.measuring.remeasureDue(outcomeId);
        this.#failedAt.delete(outcomeId.value);
      } catch (error) {
        this.#failedAt.set(outcomeId.value, now);
        this.reports.report(error, { source: this.name });
        this.logger.error(
          { err: error, outcomeId: outcomeId.value },
          'A config change outcome could not be measured again',
        );
      }
    }
  }
}
