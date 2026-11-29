import {
  CorrectionPattern,
  type PatternMember,
} from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import { CorrectionPatternVersionConflictError } from '@maintenance/domain/exceptions/correction-pattern-version-conflict.error';
import type { CorrectionPatternRepository } from '@maintenance/domain/repositories/correction-pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternRoute } from '@maintenance/domain/value-objects/pattern-route';
import {
  correctionPattern,
  patternMember,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, inArray, type SQL } from 'drizzle-orm';

type Row = typeof correctionPattern.$inferSelect;
type MemberRow = typeof patternMember.$inferSelect;

const routeOf = (row: Row): PatternRoute | null => {
  switch (row.routeKind) {
    case null:
      return null;
    case 'task':
      if (!nonEmpty(row.routeTaskId)) {
        throw new InconsistentStateError(
          'correction pattern',
          'is routed to a task it does not name',
        );
      }
      return { kind: 'task', taskId: TaskId.of(row.routeTaskId) };
    case 'search':
      return { kind: 'search' };
    case 'memory':
      if (!nonEmpty(row.routeMemoryId)) {
        throw new InconsistentStateError(
          'correction pattern',
          'is routed to a memory it does not name',
        );
      }
      return { kind: 'memory', memoryId: row.routeMemoryId };
  }
};

const memberOf = (row: MemberRow): PatternMember => ({
  correctionId: CorrectionId.of(row.correctionId),
  taskId: TaskId.of(row.taskId),
  stationId: StationId.of(row.stationId),
  at: row.at,
});

const patternOf = (
  row: Row,
  members: readonly MemberRow[],
): CorrectionPattern =>
  CorrectionPattern.rehydrate({
    id: PatternId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    lineId: LineId.of(row.lineId),
    key: row.key,
    summary: row.summary,
    type: row.type,
    members: members.map(memberOf),
    state: row.state,
    route: routeOf(row),
    surfacedAt: row.surfacedAt,
    fixingSince: row.fixingSince,
    searchClaimedAt: row.searchClaimedAt,
    dismissal:
      row.dismissedAt && row.dismissedUntil
        ? {
            by: nonEmpty(row.dismissedBy) ? UserId.of(row.dismissedBy) : null,
            at: row.dismissedAt,
            until: row.dismissedUntil,
          }
        : null,
    historyCheck:
      nonEmpty(row.checkCommand) && row.checkedAt && row.checkResults
        ? HistoryCheck.of({
            command: row.checkCommand,
            at: row.checkedAt,
            results: row.checkResults.map((each) => ({
              correctionId: CorrectionId.of(each.correctionId),
              outcome: each.outcome,
              paths: each.paths,
              pathsOmitted: each.pathsOmitted,
            })),
          })
        : null,
    history: {
      filed: row.filedCount,
      merged: row.mergedCount,
      closed: row.closedCount,
      dismissed: row.dismissedCount,
    },
    version: row.version,
  });

const columnsOf = (pattern: CorrectionPattern) => {
  const route = pattern.route;
  const check = pattern.historyCheck;

  return {
    workspaceId: pattern.workspaceId.value,
    teamId: pattern.teamId.value,
    lineId: pattern.lineId.value,
    key: pattern.key,
    summary: pattern.summary,
    type: pattern.type,
    state: pattern.state,
    routeKind: route?.kind ?? null,
    routeTaskId: route?.kind === 'task' ? route.taskId.value : null,
    routeMemoryId: route?.kind === 'memory' ? route.memoryId : null,
    surfacedAt: pattern.surfacedAt,
    fixingSince: pattern.fixingSince,
    searchClaimedAt: pattern.searchClaimedAt,
    dismissedBy: pattern.dismissal?.by?.value ?? null,
    dismissedAt: pattern.dismissal?.at ?? null,
    dismissedUntil: pattern.dismissal?.until ?? null,
    checkCommand: check?.command ?? null,
    checkedAt: check?.at ?? null,
    checkResults:
      check?.results.map((each) => ({
        correctionId: each.correctionId.value,
        outcome: each.outcome,
        paths: [...each.paths],
        pathsOmitted: each.pathsOmitted,
      })) ?? null,
    filedCount: pattern.history.filed,
    mergedCount: pattern.history.merged,
    closedCount: pattern.history.closed,
    dismissedCount: pattern.history.dismissed,
  };
};

@Injectable()
export class DrizzleCorrectionPatternRepository implements CorrectionPatternRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(id: PatternId): Promise<CorrectionPattern | null> {
    return (
      firstOf(await this.where(eq(correctionPattern.id, id.value))) ?? null
    );
  }

  ofLine(lineId: LineId): Promise<CorrectionPattern[]> {
    return this.where(eq(correctionPattern.lineId, lineId.value));
  }

  async ofLineLocked(lineId: LineId): Promise<CorrectionPattern[]> {
    const rows = await this.context.db
      .select()
      .from(correctionPattern)
      .where(eq(correctionPattern.lineId, lineId.value))
      .for('update');

    return this.withMembers(rows);
  }

  async withKey(
    lineId: LineId,
    key: string,
  ): Promise<CorrectionPattern | null> {
    return (
      firstOf(
        await this.where(
          and(
            eq(correctionPattern.lineId, lineId.value),
            eq(correctionPattern.key, key),
          ),
        ),
      ) ?? null
    );
  }

  async fixedIn(taskId: TaskId): Promise<CorrectionPattern | null> {
    return (
      firstOf(
        await this.where(
          and(
            eq(correctionPattern.routeKind, 'task'),
            eq(correctionPattern.routeTaskId, taskId.value),
          ),
        ),
      ) ?? null
    );
  }

  async withTask(taskId: TaskId): Promise<CorrectionPattern[]> {
    const ids = await this.context.db
      .selectDistinct({ id: patternMember.patternId })
      .from(patternMember)
      .where(eq(patternMember.taskId, taskId.value));

    return ids.length === 0
      ? []
      : this.where(
          inArray(
            correctionPattern.id,
            ids.map((each) => each.id),
          ),
        );
  }

  fixing(): Promise<CorrectionPattern[]> {
    return this.where(eq(correctionPattern.state, 'fixing'));
  }

  ofTeam(teamId: TeamId): Promise<CorrectionPattern[]> {
    return this.where(eq(correctionPattern.teamId, teamId.value));
  }

  ofWorkspace(workspaceId: WorkspaceId): Promise<CorrectionPattern[]> {
    return this.where(eq(correctionPattern.workspaceId, workspaceId.value));
  }

  async add(added: CorrectionPattern): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(correctionPattern)
        .values({
          id: added.id.value,
          ...columnsOf(added),
          version: added.version,
        })
        .onConflictDoNothing()
        .returning({ id: correctionPattern.id });

      if (written.length === 0) {
        throw new CorrectionPatternVersionConflictError();
      }

      await this.membersReplaced(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: CorrectionPattern): Promise<void> {
    if (saved.isWithdrawn) {
      await this.removed(saved);
      return;
    }

    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(correctionPattern)
        .set({ ...columnsOf(saved), version: saved.version + 1 })
        .where(
          and(
            eq(correctionPattern.id, saved.id.value),
            eq(correctionPattern.version, saved.version),
          ),
        )
        .returning({ id: correctionPattern.id });

      if (written.length === 0) {
        throw new CorrectionPatternVersionConflictError();
      }

      await this.membersReplaced(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async removed(removed: CorrectionPattern): Promise<void> {
    await this.context.inTransaction(async () => {
      const gone = await this.context.db
        .delete(correctionPattern)
        .where(
          and(
            eq(correctionPattern.id, removed.id.value),
            eq(correctionPattern.version, removed.version),
          ),
        )
        .returning({ id: correctionPattern.id });

      if (gone.length === 0) {
        throw new CorrectionPatternVersionConflictError();
      }

      await this.context.db
        .delete(patternMember)
        .where(eq(patternMember.patternId, removed.id.value));
      await this.events.dispatch(removed.pullEvents());
    });
  }

  private async membersReplaced(pattern: CorrectionPattern): Promise<void> {
    await this.context.db
      .delete(patternMember)
      .where(eq(patternMember.patternId, pattern.id.value));
    await this.context.db.insert(patternMember).values(
      pattern.members.map((each) => ({
        patternId: pattern.id.value,
        correctionId: each.correctionId.value,
        taskId: each.taskId.value,
        stationId: each.stationId.value,
        at: each.at,
      })),
    );
  }

  private async where(
    condition: SQL | undefined,
  ): Promise<CorrectionPattern[]> {
    const rows = await this.context.db
      .select()
      .from(correctionPattern)
      .where(condition);

    return this.withMembers(rows);
  }

  private async withMembers(
    rows: readonly Row[],
  ): Promise<CorrectionPattern[]> {
    if (rows.length === 0) {
      return [];
    }

    const members = await this.context.db
      .select()
      .from(patternMember)
      .where(
        inArray(
          patternMember.patternId,
          rows.map((each) => each.id),
        ),
      )
      .orderBy(patternMember.at);

    return rows.map((row) =>
      patternOf(
        row,
        members.filter((each) => each.patternId === row.id),
      ),
    );
  }
}
