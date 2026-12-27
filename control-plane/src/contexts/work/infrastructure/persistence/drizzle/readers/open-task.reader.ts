import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type {
  CompletedTaskReading,
  OpenTaskReaderPort,
  OpenTaskReading,
  WholeCompletedTaskReading,
} from '@work/application/ports/open-task-reader.port';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import {
  task,
  taskNote,
  taskPullRequest,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  type SQL,
} from 'drizzle-orm';

@Injectable()
export class DrizzleOpenTaskReader implements OpenTaskReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async newest(
    lineId: LineId,
    current: TaskId | null,
    limit: number,
  ): Promise<readonly OpenTaskReading[]> {
    const rows = await this.open(
      and(
        eq(workStation.lineId, lineId.value),
        current ? ne(task.id, current.value) : undefined,
      ),
    )
      .orderBy(desc(task.createdAt), desc(task.id))
      .limit(limit);

    return this.read(rows);
  }

  async completedSince(
    lineId: LineId,
    since: Date,
    limit: number,
  ): Promise<readonly CompletedTaskReading[]> {
    return this.readCompleted(
      await this.completed(
        and(eq(workStation.lineId, lineId.value), gte(task.finishedAt, since)),
      )
        .orderBy(desc(task.finishedAt), desc(task.id))
        .limit(limit),
    );
  }

  async findCompleted(
    taskId: TaskId,
  ): Promise<WholeCompletedTaskReading | null> {
    return (
      firstOf(
        await this.readCompleted(
          await this.completed(eq(task.id, taskId.value)).limit(1),
        ),
      ) ?? null
    );
  }

  private completed(where: SQL | undefined) {
    return this.db
      .select({
        id: task.id,
        title: task.title,
        stationId: task.stationId,
        description: task.description,
        completedAt: task.finishedAt,
      })
      .from(task)
      .innerJoin(workStation, eq(workStation.stationId, task.stationId))
      .where(and(where, isNotNull(task.finishedAt), eq(task.isSetup, false)))
      .$dynamic();
  }

  private async readCompleted(
    rows: readonly {
      readonly id: string;
      readonly title: string;
      readonly stationId: string;
      readonly description: string | null;
      readonly completedAt: Date | null;
    }[],
  ): Promise<readonly WholeCompletedTaskReading[]> {
    const ids = rows.map((row) => row.id);
    const [lastNotes, pullRequests] = await Promise.all([
      this.lastNotes(ids),
      this.pullRequestsOf(ids),
    ]);

    return rows.flatMap((row) =>
      row.completedAt
        ? [
            {
              id: TaskId.of(row.id),
              title: TaskTitle.of(row.title),
              stationId: StationId.of(row.stationId),
              description: row.description,
              completedAt: row.completedAt,
              pullRequests: pullRequests
                .filter((each) => each.taskId === row.id)
                .map((each) => each.url),
              lastNote: lastNotes.get(row.id) ?? null,
            },
          ]
        : [],
    );
  }

  private async pullRequestsOf(taskIds: readonly string[]) {
    return taskIds.length === 0
      ? []
      : this.db
          .select({ taskId: taskPullRequest.taskId, url: taskPullRequest.url })
          .from(taskPullRequest)
          .where(inArray(taskPullRequest.taskId, [...taskIds]))
          .orderBy(taskPullRequest.taskId, taskPullRequest.url);
  }

  async find(taskId: TaskId): Promise<OpenTaskReading | null> {
    return (
      firstOf(
        await this.read(await this.open(eq(task.id, taskId.value)).limit(1)),
      ) ?? null
    );
  }

  private open(where: SQL | undefined) {
    return this.db
      .select({
        id: task.id,
        title: task.title,
        stationId: task.stationId,
        createdAt: task.createdAt,
        description: task.description,
      })
      .from(task)
      .innerJoin(workStation, eq(workStation.stationId, task.stationId))
      .where(
        and(
          where,
          ne(workStation.kind, 'completed'),
          isNull(task.finishedAt),
          eq(task.isSetup, false),
        ),
      )
      .$dynamic();
  }

  private async read(
    rows: readonly {
      readonly id: string;
      readonly title: string;
      readonly stationId: string;
      readonly createdAt: Date;
      readonly description: string | null;
    }[],
  ): Promise<readonly OpenTaskReading[]> {
    const lastNotes = await this.lastNotes(rows.map((row) => row.id));

    return rows.map((row) => ({
      id: TaskId.of(row.id),
      title: TaskTitle.of(row.title),
      stationId: StationId.of(row.stationId),
      createdAt: row.createdAt,
      description: row.description,
      lastNote: lastNotes.get(row.id) ?? null,
    }));
  }

  private async lastNotes(
    taskIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (taskIds.length === 0) {
      return new Map();
    }

    const rows = await this.db
      .selectDistinctOn([taskNote.taskId], {
        taskId: taskNote.taskId,
        body: taskNote.body,
      })
      .from(taskNote)
      .where(inArray(taskNote.taskId, [...taskIds]))
      .orderBy(taskNote.taskId, desc(taskNote.position));

    return new Map(rows.map((row) => [row.taskId, row.body] as const));
  }
}
