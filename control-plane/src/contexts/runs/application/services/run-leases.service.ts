import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

export class RunLeases {
  readonly name = 'Expiring run leases';

  constructor(
    private readonly runs: RunRepository,
    private readonly logger: LoggerPort,
  ) {}

  async expireLeases(now: Date): Promise<readonly Run[]> {
    const expired: Run[] = [];

    for (const expiring of await this.runs.expiredLeases(now)) {
      if (!expiring.leaseExpired(now)) {
        continue;
      }

      // A run that cannot be put back must not hold up the runs of others.
      try {
        const next = expiring.expireLease(now);

        if (await this.saved(next)) {
          expired.push(next);
        }
      } catch (error) {
        this.logger.error(
          {
            err: error,
            runId: expiring.id.value,
            workspaceId: expiring.workspaceId.value,
          },
          'Could not expire the lease of a run, and goes on with the others',
        );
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
