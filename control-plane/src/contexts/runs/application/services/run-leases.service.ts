import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';

// A run whose lease ran out waits for a runner, so it is never left for as long as other entries.
const LONGEST_REST_MS = 5 * 60_000;

export class RunLeases {
  readonly name = 'Expiring run leases';

  readonly #expiring: EntriesApart;

  constructor(
    private readonly runs: RunRepository,
    apart: EntriesApartOf,
  ) {
    this.#expiring = apart.job(this.name, { longestMs: LONGEST_REST_MS });
  }

  async expireLeases(now: Date): Promise<readonly Run[]> {
    const expired: Run[] = [];

    for (const expiring of await this.runs.expiredLeases(now)) {
      const next = await this.#expiring.work(
        {
          key: expiring.id.value,
          about: {
            runId: expiring.id.value,
            workspaceId: expiring.workspaceId.value,
          },
        },
        async () => {
          const run = await this.runs.findById(expiring.id);

          if (!run?.leaseExpired(now)) {
            return null;
          }

          const requeued = run.expireLease(now);

          return (await this.saved(requeued)) ? requeued : null;
        },
      );

      if (next.kind === 'done' && next.value) {
        expired.push(next.value);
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
