import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  codeOf,
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import {
  type DroppedRun,
  type FailedRefreshes,
  ReplaySet,
  type ReplaySetRefresh,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { ReplaySetVersionConflictError } from '@replays/domain/exceptions/replay-set-version-conflict.error';
import { StationHasReplaySetError } from '@replays/domain/exceptions/station-has-replay-set.error';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { RefreshCutoff } from '@replays/domain/services/replay-set-refresh';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import {
  replaySet,
  replaySetEntry,
  type StoredDroppedRun,
  type StoredSetRefresh,
} from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  eq,
  inArray,
  isNull,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

const AT_STATION = 'replay_set_station_idx';

type SetRow = typeof replaySet.$inferSelect;

type EntryRow = typeof replaySetEntry.$inferSelect;

const refreshOf = (stored: StoredSetRefresh | null): ReplaySetRefresh | null =>
  stored && {
    at: new Date(stored.at),
    added: stored.added.map((each) => RunId.of(each)),
    removed: stored.removed.map((each) => RunId.of(each)),
  };

const storedRefreshOf = (
  refresh: ReplaySetRefresh | null,
): StoredSetRefresh | null =>
  refresh && {
    at: refresh.at.toISOString(),
    added: refresh.added.map((each) => each.value),
    removed: refresh.removed.map((each) => each.value),
  };

const storedDroppedOf = (
  dropped: readonly DroppedRun[],
): readonly StoredDroppedRun[] =>
  dropped.map((each) => ({
    runId: each.runId.value,
    at: each.at.toISOString(),
  }));

const toSet = (row: SetRow, entries: readonly EntryRow[]): ReplaySet =>
  ReplaySet.rehydrate({
    id: ReplaySetId.of(row.id),
    station: {
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    },
    entries: entries
      .filter((each) => each.setId === row.id)
      .map((each) =>
        ReplaySetEntry.of({
          runId: RunId.of(each.runId),
          taskId: TaskId.of(each.taskId),
          endedAt: each.endedAt,
          addedAt: each.addedAt,
          reference: AcceptedReference.of({
            run: RunId.of(each.referenceRunId),
            stacks: each.referenceStacks,
            question: each.referenceQuestion,
          }),
        }),
      ),
    createdAt: row.createdAt,
    refreshedAt: row.refreshedAt,
    lastRefresh: refreshOf(row.lastRefresh),
    failedRefreshes:
      row.refreshRetryAt === null
        ? null
        : { count: row.failedRefreshes, retryAt: row.refreshRetryAt },
    stationGoneAt: row.stationGoneAt,
    dropped: row.dropped.map((each) => ({
      runId: RunId.of(each.runId),
      at: new Date(each.at),
    })),
    version: row.version,
  });

const storedFailedRefreshesOf = (failed: FailedRefreshes | null) => ({
  failedRefreshes: failed?.count ?? 0,
  refreshRetryAt: failed?.retryAt ?? null,
});

@Injectable()
export class DrizzleReplaySetRepository implements ReplaySetRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(id: ReplaySetId): Promise<ReplaySet | null> {
    const found = firstOf(await this.withEntries(eq(replaySet.id, id.value)));

    return found ?? null;
  }

  findMany(ids: readonly ReplaySetId[]): Promise<readonly ReplaySet[]> {
    if (ids.length === 0) {
      return Promise.resolve([]);
    }

    return this.withEntries(
      inArray(replaySet.id, [...new Set(ids.map((each) => each.value))]),
    );
  }

  async locked(id: ReplaySetId): Promise<ReplaySet | null> {
    const found = firstOf(
      await this.withEntries(eq(replaySet.id, id.value), true),
    );

    return found ?? null;
  }

  ofLine(lineId: LineId): Promise<readonly ReplaySet[]> {
    return this.withEntries(eq(replaySet.lineId, lineId.value));
  }

  async ofStation(stationId: StationId): Promise<ReplaySet | null> {
    const found = firstOf(
      await this.withEntries(eq(replaySet.stationId, stationId.value)),
    );

    return found ?? null;
  }

  async dueForRefresh(cutoff: RefreshCutoff): Promise<readonly ReplaySet[]> {
    const rows = await this.context.db
      .select()
      .from(replaySet)
      .where(
        and(
          isNull(replaySet.stationGoneAt),
          or(
            isNull(replaySet.refreshRetryAt),
            lte(replaySet.refreshRetryAt, cutoff.at),
          ),
          or(
            isNull(replaySet.refreshedAt),
            lt(replaySet.refreshedAt, cutoff.before),
            and(
              lt(replaySet.refreshedAt, cutoff.unfilledBefore),
              sql`(select count(*) from ${replaySetEntry} where ${replaySetEntry.setId} = ${replaySet.id}) < ${cutoff.size}`,
            ),
          ),
        ),
      )
      .orderBy(
        sql`${replaySet.refreshedAt} asc nulls first`,
        asc(replaySet.id),
      );

    return this.setsOf(rows);
  }

  async atLiveStations(): Promise<readonly ReplaySet[]> {
    return this.setsOf(
      await this.context.db
        .select()
        .from(replaySet)
        .where(isNull(replaySet.stationGoneAt))
        .orderBy(asc(replaySet.id)),
    );
  }

  async add(added: ReplaySet): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.context
        .inSavepoint(() =>
          this.context.db.insert(replaySet).values({
            id: added.id.value,
            workspaceId: added.workspaceId.value,
            teamId: added.teamId.value,
            lineId: added.station.lineId.value,
            stationId: added.station.stationId.value,
            createdAt: added.createdAt,
            refreshedAt: added.refreshedAt,
            lastRefresh: storedRefreshOf(added.lastRefresh),
            ...storedFailedRefreshesOf(added.failedRefreshes),
            dropped: storedDroppedOf(added.dropped),
            version: added.version,
          }),
        )
        .catch((error: unknown) => {
          if (violates(error, UNIQUE_VIOLATION, AT_STATION)) {
            throw new StationHasReplaySetError(added.station.stationId);
          }
          if (codeOf(error) === UNIQUE_VIOLATION) {
            throw new ReplaySetVersionConflictError(added.id.value);
          }
          throw error;
        });
      await this.writeEntries(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: ReplaySet): Promise<void> {
    await this.context.inTransaction(async () => {
      const at = and(
        eq(replaySet.id, saved.id.value),
        eq(replaySet.version, saved.version),
      );
      const written = saved.isDeleted
        ? await this.context.db
            .delete(replaySet)
            .where(at)
            .returning({ id: replaySet.id })
        : await this.context.db
            .update(replaySet)
            .set({
              refreshedAt: saved.refreshedAt,
              lastRefresh: storedRefreshOf(saved.lastRefresh),
              ...storedFailedRefreshesOf(saved.failedRefreshes),
              stationGoneAt: saved.stationGoneAt,
              dropped: storedDroppedOf(saved.dropped),
              version: saved.version + 1,
            })
            .where(at)
            .returning({ id: replaySet.id });

      if (written.length === 0) {
        throw new ReplaySetVersionConflictError(saved.id.value);
      }

      if (!saved.isDeleted) {
        await this.writeEntries(saved);
      }
      await this.events.dispatch(saved.pullEvents());
    });
  }

  ofTeam(teamId: TeamId): Promise<readonly ReplaySet[]> {
    return this.withEntries(eq(replaySet.teamId, teamId.value));
  }

  private async writeEntries(set: ReplaySet): Promise<void> {
    await this.context.db
      .delete(replaySetEntry)
      .where(eq(replaySetEntry.setId, set.id.value));

    if (set.entries.length > 0) {
      await this.context.db.insert(replaySetEntry).values(
        set.entries.map((each) => ({
          setId: set.id.value,
          runId: each.runId.value,
          taskId: each.taskId.value,
          endedAt: each.endedAt,
          addedAt: each.addedAt,
          referenceRunId: each.reference.run.value,
          referenceStacks: [...each.reference.stacks],
          referenceQuestion: each.reference.question,
        })),
      );
    }
  }

  private async withEntries(
    where: SQL | undefined,
    locked = false,
  ): Promise<readonly ReplaySet[]> {
    const query = this.context.db
      .select()
      .from(replaySet)
      .where(where)
      .orderBy(asc(replaySet.createdAt), asc(replaySet.id));

    return this.setsOf(locked ? await query.for('update') : await query);
  }

  private async setsOf(rows: readonly SetRow[]): Promise<readonly ReplaySet[]> {
    if (rows.length === 0) {
      return [];
    }

    const entries = await this.context.db
      .select()
      .from(replaySetEntry)
      .where(
        inArray(
          replaySetEntry.setId,
          rows.map((each) => each.id),
        ),
      )
      .orderBy(asc(replaySetEntry.addedAt), asc(replaySetEntry.runId));

    return rows.map((row) => toSet(row, entries));
  }
}
