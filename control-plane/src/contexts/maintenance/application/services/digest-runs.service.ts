import type {
  RecordedAttemptsPage,
  RunTrailsPort,
} from '@maintenance/application/ports/run-trails.port';
import {
  isCurrentDigest,
  type RunAttempt,
  type RunDigest,
  runDigestKeyOf,
  type StoredRunDigest,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { RunDigestVersionConflictError } from '@maintenance/domain/exceptions/run-digest-version-conflict.error';
import type { RunDigestRepository } from '@maintenance/domain/repositories/run-digest.repository';
import {
  runDigestOf,
  undigestibleDigestOf,
} from '@maintenance/domain/services/run-digests';
import { RUN_DIGEST_RETENTION_MS } from '@maintenance/domain/services/usage-detectors/digest-detection';
import type {
  RecordedTaskAttempt,
  TrailRead,
} from '@maintenance/domain/value-objects/run-trail';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { OutagesPort } from '@shared-kernel/application/ports/outages.port';
import { StopsAtOne } from '@shared-kernel/application/services/stops-at-one';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

type Digested = 'digested' | 'unreadable' | 'undigestible' | 'none';

export interface DigestedPage {
  readonly read: number;
  readonly digested: number;
  readonly unreadable: number;
  readonly undigestible: number;
  // The attempts passed over: their digest could not be made or saved.
  readonly failed: readonly RunAttempt[];
  readonly next: string | null;
}

const endedBy = (
  page: RecordedAttemptsPage,
  until: Date,
): RecordedAttemptsPage => {
  const attempts = page.attempts.filter(
    (each) => each.recordedAt.getTime() <= until.getTime(),
  );

  return attempts.length === page.attempts.length
    ? page
    : { read: page.read, attempts, next: null };
};

export class DigestRuns {
  readonly #stops = new StopsAtOne();

  constructor(
    private readonly trails: RunTrailsPort,
    private readonly digests: RunDigestRepository,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly reports: ErrorReportsPort,
    private readonly shape: number,
    private readonly outages: OutagesPort,
  ) {}

  async usageRecorded(runId: RunId, attempt: number): Promise<void> {
    const stored = (await this.digests.storedOf([{ runId, attempt }])).get(
      runDigestKeyOf(runId, attempt),
    );

    if (stored && isCurrentDigest(stored, this.shape)) {
      return;
    }

    const recorded = await this.trails.recordedAttemptOf(runId, attempt);

    if (recorded) {
      await this.digested(recorded, stored);
    }
  }

  // Whether the attempt no longer waits for its digest. A failure of its own is logged; an outage is thrown.
  async triedAgain({ runId, attempt }: RunAttempt): Promise<boolean> {
    try {
      await this.usageRecorded(runId, attempt);
      return true;
    } catch (error) {
      if (this.outages.isOutage(error)) {
        throw error;
      }

      this.failedAlone(error, { runId, attempt });
      return false;
    }
  }

  // An attempt that fails is passed over, so that it holds up no other run of any workspace. An outage stops the page, which is read again; one that stopped at the same attempt each time passes over it too.
  async page(input: {
    readonly after: string | null;
    readonly limit: number;
    readonly until?: Date;
    // Attempts left out, as they wait to be tried again.
    readonly except?: readonly RunAttempt[];
    // Once it aborts, the page ends after the attempt it is at.
    readonly stopping?: AbortSignal;
  }): Promise<DigestedPage> {
    const since = new Date(
      this.clock.now().getTime() - RUN_DIGEST_RETENTION_MS,
    );
    const read = await this.trails.recordedTaskAttemptsSince(
      since,
      input.after,
      input.limit,
    );
    const page = input.until ? endedBy(read, input.until) : read;
    const stored = await this.digests.storedOf(page.attempts);
    const counts: Record<Digested, number> = {
      digested: 0,
      unreadable: 0,
      undigestible: 0,
      none: 0,
    };
    const failed: RunAttempt[] = [];
    const except = new Set(
      (input.except ?? []).map((each) =>
        runDigestKeyOf(each.runId, each.attempt),
      ),
    );

    for (const attempt of page.attempts) {
      if (input.stopping?.aborted) {
        break;
      }

      const key = runDigestKeyOf(attempt.runId, attempt.attempt);

      if (except.has(key)) {
        continue;
      }

      const known = stored.get(key);

      if (known && isCurrentDigest(known, this.shape)) {
        continue;
      }

      try {
        counts[await this.digested(attempt, known)] += 1;
        this.#stops.passed(key);
      } catch (error) {
        if (this.outages.isOutage(error) && !this.#stops.tooOftenAt(key)) {
          throw error;
        }

        this.failedAlone(error, attempt);
        failed.push({ runId: attempt.runId, attempt: attempt.attempt });
      }
    }

    return {
      read: page.read,
      digested: counts.digested,
      unreadable: counts.unreadable,
      undigestible: counts.undigestible,
      failed,
      next: page.next,
    };
  }

  private failedAlone(error: unknown, { runId, attempt }: RunAttempt): void {
    this.logger.error(
      { err: error, runId: runId.value, attempt },
      'Spotlight could not keep the digest of this run attempt, and goes on with the others',
    );
    this.reports.report(error, { source: 'Run digests', runId: runId.value });
  }

  private async digested(
    recorded: RecordedTaskAttempt,
    stored: StoredRunDigest | undefined,
  ): Promise<Digested> {
    const digest = this.digestOf(
      recorded,
      await this.trails.trailOf(recorded.runId, recorded.attempt),
    );

    if (stored && !digest.supersedes(stored)) {
      return 'none';
    }

    try {
      await (stored
        ? this.digests.save(digest.replacing(stored))
        : this.digests.add(digest));
    } catch (error) {
      if (error instanceof RunDigestVersionConflictError) {
        return 'none';
      }

      throw error;
    }

    return digest.state;
  }

  private digestOf(recorded: RecordedTaskAttempt, read: TrailRead): RunDigest {
    const digesting = { digestedAt: this.clock.now(), shape: this.shape };

    if (read.kind === 'unbuilt') {
      return this.undigestible(recorded, read.error, digesting);
    }

    try {
      return runDigestOf(
        { ...recorded, trail: read.kind === 'read' ? read.trail : null },
        digesting,
      );
    } catch (error) {
      return this.undigestible(recorded, error, digesting);
    }
  }

  private undigestible(
    recorded: RecordedTaskAttempt,
    error: unknown,
    digesting: { readonly digestedAt: Date; readonly shape: number },
  ): RunDigest {
    this.logger.error(
      {
        err: error,
        runId: recorded.runId.value,
        attempt: recorded.attempt,
      },
      'Spotlight cannot digest this run attempt, so usage patterns count it as not failing. Rebuild the run digests once the run is repaired',
    );
    this.reports.report(error, {
      source: 'Run digests',
      workspaceId: recorded.workspaceId.value,
      teamId: recorded.teamId.value,
      taskId: recorded.taskId.value,
      runId: recorded.runId.value,
    });

    return undigestibleDigestOf(recorded, digesting);
  }
}
