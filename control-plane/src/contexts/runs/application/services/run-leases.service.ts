import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { OutagesPort } from '@shared-kernel/application/ports/outages.port';
import { OncePer } from '@shared-kernel/application/services/once-per';

const REPORTED_EVERY_MS = 60 * 60_000;

export class RunLeases {
  readonly name = 'Expiring run leases';

  readonly #reported = new OncePer(REPORTED_EVERY_MS);

  constructor(
    private readonly runs: RunRepository,
    private readonly logger: LoggerPort,
    private readonly reports: ErrorReportsPort,
    private readonly outages: OutagesPort,
  ) {}

  async expireLeases(now: Date): Promise<readonly Run[]> {
    const expired: Run[] = [];

    for (const expiring of await this.runs.expiredLeases(now)) {
      if (!expiring.leaseExpired(now)) {
        continue;
      }

      // A run that cannot be put back must not hold up the runs of others. An outage would stop them all.
      try {
        const next = expiring.expireLease(now);

        if (await this.saved(next)) {
          expired.push(next);
        }
      } catch (error) {
        if (this.outages.isOutage(error)) {
          throw error;
        }

        const about = {
          runId: expiring.id.value,
          workspaceId: expiring.workspaceId.value,
        };

        this.logger.error(
          { err: error, ...about },
          'Could not expire the lease of a run, and goes on with the others',
        );

        if (this.#reported.due(about.runId, now)) {
          this.reports.report(error, { source: this.name, ...about });
        }
      }
    }

    return expired;
  }

  private async saved(run: Run): Promise<boolean> {
    try {
      await this.runs.save(run);
      return true;
    } catch (error) {
      if (error instanceof RunVersionConflictError) {
        return false;
      }
      throw error;
    }
  }
}
