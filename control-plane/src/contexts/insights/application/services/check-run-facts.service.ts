import type { RunFactsMaintenance } from '@insights/application/services/project-run-facts.service';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { EverySoOften } from '@shared-kernel/application/services/every-so-often';

const EVERY_MS = 6 * 60 * 60_000;

const CHECKED_MS = 3 * 24 * 60 * 60_000;

const NAMED = 20;

export class CheckRunFacts implements PendingJobsPort {
  readonly name = 'Checking run facts against their runs';

  readonly #tasks: EntriesApart;

  readonly #checks = new EverySoOften(EVERY_MS);

  constructor(
    private readonly facts: RunFactsMaintenance,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    apart: EntriesApartOf,
  ) {
    this.#tasks = apart.job(this.name);
  }

  async processDue(): Promise<void> {
    const now = this.clock.now();

    // The repair runs on its own schedule even when a batch of the backfill fails.
    await this.#checks.run(now, () => this.repair(now));

    await this.facts.projectWithoutStationOutcome(this.#tasks);
  }

  private async repair(now: Date): Promise<void> {
    const drift = await this.facts.repairEndedSince(
      new Date(now.getTime() - CHECKED_MS),
      this.#tasks,
    );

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
