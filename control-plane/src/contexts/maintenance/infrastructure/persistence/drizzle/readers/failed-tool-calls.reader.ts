import type {
  FailedToolCallsPort,
  FailedToolCallsRead,
} from '@maintenance/application/ports/failed-tool-calls.port';
import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
import type { StationRunsPort } from '@maintenance/application/ports/station-runs.port';
import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import {
  type RunDigest,
  runDigestKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { runFailuresOf } from '@maintenance/domain/services/usage-detectors/failing-tool-call';
import type { ToolCallsRead } from '@maintenance/domain/value-objects/failed-tool-call';
import { runDigestOfRow } from '@maintenance/infrastructure/persistence/drizzle/mappers/run-digest.mapper';
import { runDigest } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { inArray } from 'drizzle-orm';

export class DrizzleFailedToolCalls implements FailedToolCallsPort {
  constructor(
    private readonly context: DrizzleContext,
    private readonly runs: StationRunsPort,
    private readonly trails: RunTrailsPort,
    private readonly shape: number,
  ) {}

  async failedBetween(
    place: UsageRunsPlace,
    read: FailedToolCallsRead,
  ): Promise<ToolCallsRead> {
    const runs = await this.runs.between(place, {
      after: read.after,
      until: read.until,
      count: read.runs + 1,
    });

    if (runs.length > read.runs) {
      return { kind: 'cut', cap: { most: read.runs, of: 'runs' } };
    }

    const runIds = runs.map((each) => each.runId);
    const [recorded, stored] = await Promise.all([
      this.trails.recordedAttemptsOf(runIds),
      this.digestsOf(runIds.map((each) => each.value)),
    ]);
    const digests = stored.filter((each) => each.shape >= this.shape);
    const keys = new Set(digests.map((each) => each.key));
    const undigested = runIds.some((runId) =>
      (recorded.get(runId.value) ?? []).some(
        (attempt) => !keys.has(runDigestKeyOf(runId, attempt)),
      ),
    );

    if (undigested) {
      return { kind: 'undigested' };
    }

    const byRun = new Map<string, RunDigest[]>();

    for (const digest of digests) {
      byRun.set(digest.runId.value, [
        ...(byRun.get(digest.runId.value) ?? []),
        digest,
      ]);
    }

    return {
      kind: 'read',
      runs: runs.map((run) => {
        const ofRun = byRun.get(run.runId.value) ?? [];

        return {
          beganAt: run.beganAt,
          attempts: ofRun.length,
          unread: ofRun.filter((each) => each.state !== 'digested').length,
        };
      }),
      failures: runs.flatMap((run) =>
        runFailuresOf(run, byRun.get(run.runId.value) ?? []),
      ),
    };
  }

  private async digestsOf(runIds: readonly string[]): Promise<RunDigest[]> {
    if (runIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(runDigest)
      .where(inArray(runDigest.runId, [...runIds]));

    return rows.map(runDigestOfRow);
  }
}
