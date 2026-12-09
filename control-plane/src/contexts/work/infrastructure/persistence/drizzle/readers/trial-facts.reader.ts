import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type {
  TaskRunFacts,
  TrialFactsPort,
} from '@work/application/ports/trial-facts.port';
import type { TaskNoteKind } from '@work/domain/entities/task-note.entity';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import {
  task,
  taskNote,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleTrialFacts implements TrialFactsPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async ofTaskRuns(
    runIds: readonly string[],
  ): Promise<ReadonlyMap<string, TaskRunFacts>> {
    if (runIds.length === 0) {
      return new Map();
    }

    const rows = await this.db
      .select({
        runId: dispatch.id,
        taskId: dispatch.taskId,
        stationId: dispatch.stationId,
        briefed: isNotNull(dispatch.briefedTask).mapWith(Boolean),
        reviewing: sql<string | null>`${dispatch.briefedTask}->>'reviewing'`,
        liveTask: task.id,
        title: task.title,
        notes: sql<
          {
            position: number;
            kind: TaskNoteKind;
            ofTheRun: boolean;
            byAPerson: boolean;
          }[]
        >`coalesce((select json_agg(json_build_object('position', ${taskNote.position}, 'kind', ${taskNote.kind}, 'ofTheRun', ${taskNote.runId} is not distinct from ${dispatch.id}, 'byAPerson', ${taskNote.voice} = 'person') order by ${taskNote.position}) from ${taskNote} where ${taskNote.taskId} = ${dispatch.taskId} and (${taskNote.runId} = ${dispatch.id} or ${taskNote.voice} = 'person')), '[]'::json)`,
        noteKinds: sql<
          TaskNoteKind[]
        >`coalesce((select array_agg(${taskNote.kind}::text order by ${taskNote.position}) from ${taskNote} where ${taskNote.runId} = ${dispatch.id}), '{}'::text[])`,
      })
      .from(dispatch)
      .leftJoin(task, eq(task.id, dispatch.taskId))
      .where(
        and(
          inArray(dispatch.id, [...new Set(runIds)]),
          eq(dispatch.kind, 'task'),
          eq(dispatch.driver, 'line'),
        ),
      );

    return new Map(
      rows.flatMap((row) =>
        nonEmpty(row.taskId) && nonEmpty(row.stationId)
          ? [
              [
                row.runId,
                {
                  runId: row.runId,
                  taskId: row.taskId,
                  stationId: row.stationId,
                  briefed: row.briefed,
                  reviewing: row.reviewing,
                  taskExists: row.liveTask !== null,
                  title: row.title,
                  noteKinds: row.noteKinds,
                  notes: row.notes,
                },
              ] as const,
            ]
          : [],
      ),
    );
  }
}
