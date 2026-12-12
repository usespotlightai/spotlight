import type {
  LineHandOffRun,
  LineHandOffRuns,
  LineHandOffsPort,
  LineRunsPlace,
  SentBackRunsRead,
  TaskRunsRead,
} from '@insights/application/ports/line-hand-offs.port';
import type { StationOutcome } from '@insights/domain/value-objects/station-outcome';
import { runFact } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  and,
  between,
  eq,
  exists,
  inArray,
  isNotNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

const COLUMNS = {
  runId: runFact.runId,
  taskId: runFact.taskId,
  stationId: runFact.stationId,
  beganAt: runFact.beganAt,
  passedTo: runFact.passedTo,
  passedAt: runFact.passedAt,
  decidingAction: runFact.decidingAction,
  decidingActionAt: runFact.decidingActionAt,
  stationOutcome: runFact.stationOutcome,
};

interface Row {
  readonly runId: string;
  readonly taskId: string;
  readonly stationId: string;
  readonly beganAt: Date;
  readonly passedTo: string | null;
  readonly passedAt: Date | null;
  readonly decidingAction: string | null;
  readonly decidingActionAt: Date | null;
  readonly stationOutcome: StationOutcome | null;
}

const handOffRunOf = (row: Row): LineHandOffRun => ({
  runId: row.runId,
  taskId: row.taskId,
  stationId: row.stationId,
  beganAt: row.beganAt,
  passed:
    nonEmpty(row.passedTo) && row.passedAt
      ? { to: row.passedTo, at: row.passedAt }
      : null,
  sentBackAt: row.decidingAction === 'sent-back' ? row.decidingActionAt : null,
  cameBack: row.stationOutcome === 'came-back',
});

const capped = (rows: readonly Row[], cap: number): LineHandOffRuns => ({
  runs: rows.slice(0, cap).map(handOffRunOf),
  cut: rows.length > cap,
});

@Injectable()
export class DrizzleLineHandOffs implements LineHandOffsPort {
  constructor(private readonly context: DrizzleContext) {}

  async sentBack(
    place: LineRunsPlace,
    read: SentBackRunsRead,
  ): Promise<LineHandOffRuns> {
    const earlier = alias(runFact, 'earlier');
    const rows = await this.context.db
      .select(COLUMNS)
      .from(runFact)
      .where(
        and(
          eq(runFact.workspaceId, place.workspaceId),
          eq(runFact.teamId, place.teamId),
          eq(runFact.lineId, place.lineId),
          eq(runFact.stationId, read.stationId),
          or(
            and(
              eq(runFact.decidingAction, 'sent-back'),
              between(runFact.decidingActionAt, read.from, read.until),
            ),
            and(
              isNotNull(runFact.passedTo),
              between(runFact.passedAt, read.from, read.until),
              exists(
                this.context.db
                  .select({ one: sql`1` })
                  .from(earlier)
                  .where(
                    and(
                      eq(earlier.taskId, runFact.taskId),
                      eq(earlier.stationId, runFact.passedTo),
                      lt(earlier.beganAt, runFact.beganAt),
                    ),
                  ),
              ),
            ),
          ),
        ),
      )
      .orderBy(
        sql`${runFact.beganAt} asc`,
        sql`${runFact.runId} collate "C" asc`,
      )
      .limit(read.cap + 1);

    return capped(rows, read.cap);
  }

  async ofTasks(
    place: LineRunsPlace,
    read: TaskRunsRead,
  ): Promise<LineHandOffRuns> {
    if (read.taskIds.length === 0) {
      return { runs: [], cut: false };
    }

    const rows = await this.context.db
      .select(COLUMNS)
      .from(runFact)
      .where(
        and(
          inArray(runFact.taskId, [...read.taskIds]),
          eq(runFact.workspaceId, place.workspaceId),
          eq(runFact.teamId, place.teamId),
          eq(runFact.lineId, place.lineId),
        ),
      )
      .orderBy(
        sql`${runFact.beganAt} asc`,
        sql`${runFact.runId} collate "C" asc`,
      )
      .limit(read.cap + 1);

    return capped(rows, read.cap);
  }
}
