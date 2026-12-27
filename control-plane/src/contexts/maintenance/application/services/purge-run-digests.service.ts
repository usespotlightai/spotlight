import type { StoredRunDigest } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { RunDigestVersionConflictError } from '@maintenance/domain/exceptions/run-digest-version-conflict.error';
import type { RunDigestRepository } from '@maintenance/domain/repositories/run-digest.repository';
import { RUN_DIGEST_RETENTION_MS } from '@maintenance/domain/services/usage-detectors/digest-detection';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';

const PURGE_EVERY_MS = 6 * 60 * 60 * 1000;

const BATCH = 200;

const MAX_BATCHES = 25;

export class PurgeRunDigests implements PendingJobsPort {
  readonly name = 'Run digest retention';

  #purgedAt: Date | null = null;

  constructor(
    private readonly digests: RunDigestRepository,
    private readonly clock: ClockPort,
  ) {}

  async processDue(stopping?: AbortSignal): Promise<void> {
    const now = this.clock.now();

    if (
      this.#purgedAt &&
      now.getTime() - this.#purgedAt.getTime() < PURGE_EVERY_MS
    ) {
      return;
    }

    this.#purgedAt = now;
    await this.purge(stopping);
  }

  async purge(stopping?: AbortSignal): Promise<number> {
    const cutoff = new Date(
      this.clock.now().getTime() - RUN_DIGEST_RETENTION_MS,
    );
    let removed = 0;

    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const expired = await this.digests.recordedBefore(cutoff, BATCH);

      for (const each of expired) {
        if (stopping?.aborted) {
          return removed;
        }

        removed += (await this.removed(each)) ? 1 : 0;
      }

      if (expired.length < BATCH) {
        break;
      }
    }

    return removed;
  }

  private async removed(digest: StoredRunDigest): Promise<boolean> {
    try {
      await this.digests.remove(digest);
      return true;
    } catch (error) {
      if (error instanceof RunDigestVersionConflictError) {
        return false;
      }

      throw error;
    }
  }
}
