import type { StationWindowRunsPort } from '@insights/application/ports/station-window-runs.port';
import type {
  FailedToolCallsPort,
  FailedToolCallsRead,
} from '@maintenance/application/ports/failed-tool-calls.port';
import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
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
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { inArray } from 'drizzle-orm';

export class DrizzleFailedToolCalls implements FailedToolCallsPort {
  constructor(
    private readonly context: DrizzleContext,
    private readonly runs: StationWindowRunsPort,
    private readonly trails: RunTrailsPort,
  ) {}

  async failedBetween(
    place: UsageRunsPlace,
    read: FailedToolCallsRead,
  ): Promise<ToolCallsRead> {
    const runs = await this.runs.between(
      {
        workspaceId: place.workspaceId.value,
        teamId: place.teamId.value,
        stationId: place.stationId.value,
      },
      { after: read.after, until: read.until, count: read.runs + 1 },
    );

    if (runs.length > read.runs) {
      return { kind: 'cut', cap: { most: read.runs, of: 'runs' } };
    }

    const runIds = runs.map((each) => RunId.of(each.runId));
    const [recorded, digests] = await Promise.all([
      this.trails.recordedAttemptsOf(runIds),
      this.digestsOf(runs.map((each) => each.runId)),
    ]);
    const keys = new Set(digests.map((each) => each.key));
    const undigested = runIds.some((runId) =>
      (recorded.get(runId.value) ?? []).some(
        (attempt) => !keys.has(runDigestKeyOf(runId, attempt)),
      ),
    );

    if (undigested) {
      return { kind: 'cut', cap: { most: 0, of: 'runs without a digest' } };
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
      attempts: digests.length,
      unread: digests.filter((each) => each.state !== 'digested').length,
      failures: runs.flatMap((run) =>
        runFailuresOf(
          {
            runId: RunId.of(run.runId),
            taskId: TaskId.of(run.taskId),
            beganAt: run.beganAt,
          },
          byRun.get(run.runId) ?? [],
        ),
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
