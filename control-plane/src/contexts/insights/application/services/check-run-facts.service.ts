import type { RunFactsMaintenance } from '@insights/application/services/project-run-facts.service';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';

const EVERY_MS = 6 * 60 * 60_000;

const CHECKED_MS = 3 * 24 * 60 * 60_000;

const NAMED = 20;

export class CheckRunFacts implements PendingJobsPort {
  readonly name = 'Checking run facts against their runs';

  #checkedAt: number | null = null;

  constructor(
    private readonly facts: RunFactsMaintenance,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now().getTime();

    // The repair runs on its own schedule even when a batch of the backfill fails.
    if (this.#checkedAt === null || now - this.#checkedAt >= EVERY_MS) {
      await this.repair(now);
    }

    await this.facts.projectWithoutStationOutcome();
  }

  private async repair(now: number): Promise<void> {
    this.#checkedAt = now;
    const drift = await this.facts.repairEndedSince(new Date(now - CHECKED_MS));

    if (drift.repaired.length > 0) {
      this.logger.warn(
        {
          checked: drift.checked,
          repaired: drift.repaired.length,
          runIds: drift.repaired.slice(0, NAMED),
        },
        'Run facts had drifted from their runs and were repaired',
      );
    }
  }
}
