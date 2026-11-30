import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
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
import { RUN_DIGEST_RETENTION_MS } from '@maintenance/domain/services/usage-detectors/failing-tool-call';
import type {
  RecordedTaskAttempt,
  TrailRead,
} from '@maintenance/domain/value-objects/run-trail';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

type Digested = 'digested' | 'unreadable' | 'undigestible' | 'none';

export interface DigestedPage {
  readonly read: number;
  readonly digested: number;
  readonly unreadable: number;
  readonly undigestible: number;
  readonly next: string | null;
}

export class DigestRuns {
  constructor(
    private readonly trails: RunTrailsPort,
    private readonly digests: RunDigestRepository,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly reports: ErrorReportsPort,
    private readonly shape: number,
  ) {}

  async usageRecorded(runId: RunId, attempt: number): Promise<void> {
    const stored = await this.digests.storedOf([{ runId, attempt }]);

    await this.digestedUnlessCurrent(
      { runId, attempt },
      stored.get(runDigestKeyOf(runId, attempt)),
    );
  }

  async page(input: {
    readonly after: string | null;
    readonly limit: number;
  }): Promise<DigestedPage> {
    const since = new Date(
      this.clock.now().getTime() - RUN_DIGEST_RETENTION_MS,
    );
    const page = await this.trails.recordedTaskAttemptsSince(
      since,
      input.after,
      input.limit,
    );
    const stored = await this.digests.storedOf(page.attempts);
    const counts: Record<Digested, number> = {
      digested: 0,
      unreadable: 0,
      undigestible: 0,
      none: 0,
    };

    for (const attempt of page.attempts) {
      const outcome = await this.digestedUnlessCurrent(
        attempt,
        stored.get(runDigestKeyOf(attempt.runId, attempt.attempt)),
      );
      counts[outcome] += 1;
    }

    return {
      read: page.read,
      digested: counts.digested,
      unreadable: counts.unreadable,
      undigestible: counts.undigestible,
      next: page.next,
    };
  }

  private async digestedUnlessCurrent(
    attempt: RunAttempt,
    stored: StoredRunDigest | undefined,
  ): Promise<Digested> {
    if (stored && isCurrentDigest(stored, this.shape)) {
      return 'none';
    }

    const recorded = await this.trails.recordedAttemptOf(
      attempt.runId,
      attempt.attempt,
    );

    if (!recorded) {
      return 'none';
    }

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
