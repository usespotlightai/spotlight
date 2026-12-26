import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  type RunEndingCauseContract,
  runEndingCauseOf,
} from '@runs/application/contracts/run-failure.contract';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  AgentRun,
  HistoryHandoverNote,
  HistoryNoteAt,
  HistoryMergedPullRequest,
  HistoryMergedTask,
  HistoryNote,
  HistoryPullRequestWrite,
  HistoryTask,
  HistoryTaskBranch,
  OrderingNote,
  TaskHistoryPort,
} from '@work/application/ports/task-history.port';
import { ownWordsOf } from '@work/domain/entities/task-note.entity';
import { PULL_REQUEST } from '@work/domain/value-objects/built-in-tools';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import {
  type NoteMoveRow,
  task,
  taskNote,
  taskPullRequest,
  taskPushedHead,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { toolUse } from '@work/infrastructure/persistence/drizzle/schemas/tool-use.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lt,
  lte,
  min,
  type SQL,
  sql,
} from 'drizzle-orm';

const NOTE_COLUMNS = {
  position: taskNote.position,
  kind: taskNote.kind,
  form: taskNote.form,
  voice: taskNote.voice,
  authorId: taskNote.authorId,
  body: taskNote.body,
  notice: taskNote.notice,
  at: taskNote.at,
  move: taskNote.move,
};

type NoteRow = {
  readonly position: number;
  readonly kind: string;
  readonly form: string;
  readonly voice: 'station' | 'person' | 'world';
  readonly authorId: string | null;
  readonly body: string;
  readonly notice: string | null;
  readonly at: Date;
  readonly move: NoteMoveRow | null;
};

type PersonNoteAfterRow = {
  readonly run_id: string;
  readonly task_id: string;
  readonly position: number;
};

type LineReturnRow = {
  readonly run_id: string;
  readonly move: NoteMoveRow;
};

const agentRunOf = (row: {
  readonly runId: string;
  readonly orderedAt: Date;
  readonly stationId: string;
  readonly lineId: string;
  readonly teamId: string;
}): AgentRun => ({
  runId: RunId.of(row.runId),
  teamId: TeamId.of(row.teamId),
  lineId: LineId.of(row.lineId),
  stationId: StationId.of(row.stationId),
  orderedAt: row.orderedAt,
});

const noteOf = (row: NoteRow): HistoryNote => ({
  position: row.position,
  kind: row.kind,
  form: row.form,
  voice: row.voice,
  author: nonEmpty(row.authorId) ? UserId.of(row.authorId) : null,
  text: row.body,
  ownWords: ownWordsOf(row.body, row.notice),
  at: row.at,
  movedBy:
    row.move?.by === 'person' && nonEmpty(row.move.who)
      ? {
          who: UserId.of(row.move.who),
          to: StationId.of(row.move.to),
          why: row.move.why,
        }
      : null,
});

@Injectable()
export class DrizzleTaskHistory implements TaskHistoryPort {
  constructor(private readonly context: DrizzleContext) {}

  async task(taskId: TaskId): Promise<HistoryTask | null> {
    const row = firstOf(
      await this.context.db
        .select({
          id: task.id,
          workspaceId: task.workspaceId,
          title: task.title,
          createdAt: task.createdAt,
          finishedAt: task.finishedAt,
          stationId: task.stationId,
          teamId: workStation.teamId,
          lineId: workStation.lineId,
          stationKind: workStation.kind,
        })
        .from(task)
        .innerJoin(workStation, eq(workStation.stationId, task.stationId))
        .where(eq(task.id, taskId.value)),
    );

    if (!row) {
      return null;
    }

    const pullRequests = await this.context.db
      .select({
        url: taskPullRequest.url,
        merged: taskPullRequest.merged,
        closedAt: taskPullRequest.closedAt,
      })
      .from(taskPullRequest)
      .where(eq(taskPullRequest.taskId, row.id))
      .orderBy(asc(taskPullRequest.openedAt), asc(taskPullRequest.url));

    return {
      id: TaskId.of(row.id),
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
      stationKind: row.stationKind,
      title: row.title,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
      pullRequests: pullRequests.map((each) => ({
        url: each.url,
        merged: each.merged,
        closed: each.closedAt !== null,
      })),
    };
  }

  async note(taskId: TaskId, position: number): Promise<HistoryNote | null> {
    const row = firstOf(
      await this.context.db
        .select(NOTE_COLUMNS)
        .from(taskNote)
        .where(
          and(
            eq(taskNote.taskId, taskId.value),
            eq(taskNote.position, position),
          ),
        ),
    );

    return row ? noteOf(row) : null;
  }

  async noteStation(
    taskId: TaskId,
    position: number,
  ): Promise<StationId | null> {
    const row = firstOf(
      await this.context.db
        .select({ stationId: taskNote.stationId })
        .from(taskNote)
        .where(
          and(
            eq(taskNote.taskId, taskId.value),
            eq(taskNote.position, position),
          ),
        ),
    );

    return row ? StationId.of(row.stationId) : null;
  }

  async stopAnswered(
    taskId: TaskId,
    position: number,
  ): Promise<RunEndingCauseContract | null> {
    const answer = firstOf(
      await this.context.db
        .select({ kind: taskNote.kind })
        .from(taskNote)
        .where(
          and(
            eq(taskNote.taskId, taskId.value),
            eq(taskNote.position, position),
          ),
        ),
    );

    // Only an answer answers a stop; a message after one says nothing of it.
    if (answer?.kind !== 'answered') {
      return null;
    }

    const asked = firstOf(
      await this.context.db
        .select({ failure: taskNote.failure })
        .from(taskNote)
        .where(
          and(
            eq(taskNote.taskId, taskId.value),
            eq(taskNote.kind, 'asked'),
            lt(taskNote.position, position),
          ),
        )
        .orderBy(desc(taskNote.position))
        .limit(1),
    );
    const failure = asked?.failure;

    return failure?.source === 'run'
      ? runEndingCauseOf({ cancelled: false, failure: failure.code })
      : null;
  }

  async personNoteAt(
    taskId: TaskId,
    by: UserId,
    at: Date,
  ): Promise<HistoryNote | null> {
    const row = firstOf(
      await this.context.db
        .select(NOTE_COLUMNS)
        .from(taskNote)
        .where(
          and(
            eq(taskNote.taskId, taskId.value),
            eq(taskNote.voice, 'person'),
            eq(taskNote.authorId, by.value),
            eq(taskNote.form, 'words'),
            eq(taskNote.at, at),
          ),
        )
        .orderBy(desc(taskNote.position))
        .limit(1),
    );

    return row ? noteOf(row) : null;
  }

  async agentRunBefore(taskId: TaskId, at: Date): Promise<AgentRun | null> {
    const row = firstOf(
      await this.agentRunRows(taskId, lt(dispatch.orderedAt, at))
        .orderBy(desc(dispatch.orderedAt))
        .limit(1),
    );

    return row ? agentRunOf(row) : null;
  }

  async agentRuns(taskId: TaskId): Promise<AgentRun[]> {
    const rows = await this.agentRunRows(taskId).orderBy(
      asc(dispatch.orderedAt),
      asc(dispatch.id),
    );

    return rows.map(agentRunOf);
  }

  async pullRequestWrites(taskId: TaskId): Promise<HistoryPullRequestWrite[]> {
    const rows = await this.context.db
      .select({
        runId: toolUse.runId,
        inputs: toolUse.inputs,
        at: toolUse.at,
      })
      .from(toolUse)
      .innerJoin(dispatch, eq(dispatch.id, toolUse.runId))
      .where(
        and(
          eq(dispatch.taskId, taskId.value),
          eq(dispatch.kind, 'task'),
          eq(toolUse.tool, PULL_REQUEST.value),
          eq(toolUse.failed, false),
        ),
      )
      .orderBy(asc(toolUse.at));

    return rows.map((row) => {
      const repository = row.inputs['repository'];

      return {
        runId: RunId.of(row.runId),
        repository:
          typeof repository === 'string' && nonEmpty(repository.trim())
            ? repository.trim()
            : null,
        at: row.at,
      };
    });
  }

  private agentRunRows(taskId: TaskId, narrowedTo?: SQL) {
    return this.context.db
      .select({
        runId: dispatch.id,
        orderedAt: dispatch.orderedAt,
        stationId: workStation.stationId,
        lineId: workStation.lineId,
        teamId: workStation.teamId,
      })
      .from(dispatch)
      .innerJoin(workStation, eq(workStation.stationId, dispatch.stationId))
      .where(
        and(
          eq(dispatch.taskId, taskId.value),
          eq(dispatch.kind, 'task'),
          eq(dispatch.enqueued, true),
          narrowedTo,
        ),
      )
      .$dynamic();
  }

  async handoverNotes(
    runIds: readonly RunId[],
  ): Promise<HistoryHandoverNote[]> {
    if (runIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select({ ...NOTE_COLUMNS, runId: taskNote.runId })
      .from(taskNote)
      .where(
        and(
          inArray(
            taskNote.runId,
            runIds.map((each) => each.value),
          ),
          eq(taskNote.kind, 'passed'),
        ),
      )
      .orderBy(desc(taskNote.position));
    const notes = new Map<string, HistoryHandoverNote>();

    for (const row of rows) {
      if (nonEmpty(row.runId) && !notes.has(row.runId)) {
        notes.set(row.runId, { ...noteOf(row), runId: RunId.of(row.runId) });
      }
    }

    return [...notes.values()];
  }

  async orderedOn(runIds: readonly RunId[]): Promise<readonly OrderingNote[]> {
    if (runIds.length === 0) {
      return [];
    }

    const ordering = this.context.db
      .select({
        position: taskNote.position,
        kind: taskNote.kind,
        form: taskNote.form,
        voice: taskNote.voice,
        stationId: taskNote.stationId,
        writtenBy: taskNote.runId,
      })
      .from(taskNote)
      .where(
        and(
          eq(taskNote.taskId, dispatch.taskId),
          lte(taskNote.at, dispatch.orderedAt),
        ),
      )
      .orderBy(desc(taskNote.position))
      .limit(1)
      .as('ordering');
    const rows = await this.context.db
      .select({
        runId: dispatch.id,
        position: ordering.position,
        kind: ordering.kind,
        form: ordering.form,
        voice: ordering.voice,
        stationId: ordering.stationId,
        writtenBy: ordering.writtenBy,
      })
      .from(dispatch)
      .innerJoinLateral(ordering, sql`true`)
      .where(
        and(
          inArray(
            dispatch.id,
            runIds.map((each) => each.value),
          ),
          eq(dispatch.kind, 'task'),
        ),
      );

    return rows.map((row) => ({
      runId: RunId.of(row.runId),
      position: row.position,
      kind: row.kind,
      form: row.form,
      voice: row.voice,
      stationId: StationId.of(row.stationId),
      writtenBy: nonEmpty(row.writtenBy) ? RunId.of(row.writtenBy) : null,
    }));
  }

  async lineReturnsOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, string | null>> {
    if (runIds.length === 0) {
      return new Map();
    }

    // The first move back into the run's station after the note the run handed its work on with.
    const result = await this.context.db.execute<LineReturnRow>(sql`
      select handed.run_id, back.move
      from (
        select task_id, run_id, station_id, min(position) as position
        from task_note
        where run_id = any(${sql.param(runIds.map((each) => each.value))}::text[])
          and move is not null
        group by task_id, run_id, station_id
      ) handed
      cross join lateral (
        select later.move
        from task_note later
        where later.task_id = handed.task_id
          and later.position > handed.position
          and later.move ->> 'to' = handed.station_id
        order by later.position
        limit 1
      ) back
      where back.move ->> 'by' = 'line'
    `);

    return new Map(
      result.rows.map((row) => [
        row.run_id,
        nonEmpty(row.move.happening) ? row.move.happening : null,
      ]),
    );
  }

  async lineMovesAfterDoneOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, string | null>> {
    if (runIds.length === 0) {
      return new Map();
    }

    // The first move away from the run's station after the run handed over as done, which kept the task there, unless a later run at the station handed over first: that move answers the later run's work, not this one's.
    const result = await this.context.db.execute<LineReturnRow>(sql`
      select done.run_id, onward.move
      from (
        select distinct on (task_id, run_id) task_id, run_id, station_id, position, move
        from task_note
        where run_id = any(${sql.param(runIds.map((each) => each.value))}::text[])
          and (move is not null or kind = 'passed')
        order by task_id, run_id, position
      ) done
      cross join lateral (
        select later.move
        from task_note later
        where later.task_id = done.task_id
          and later.position > done.position
          and later.station_id = done.station_id
          and (
            later.move is not null
            or (later.kind = 'passed' and later.run_id <> done.run_id)
          )
        order by later.position
        limit 1
      ) onward
      where done.move is null
        and onward.move ->> 'by' = 'line'
    `);

    return new Map(
      result.rows.map((row) => [
        row.run_id,
        nonEmpty(row.move.happening) ? row.move.happening : null,
      ]),
    );
  }

  async personNotesAfter(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, HistoryNoteAt>> {
    if (runIds.length === 0) {
      return new Map();
    }

    // The note right after the run's last one, kept when a person wrote it or made its move at the run's station.
    const result = await this.context.db.execute<PersonNoteAfterRow>(sql`
      select last.run_id, last.task_id, next.position
      from (
        select task_id, run_id, station_id, max(position) as position
        from task_note
        where run_id = any(${sql.param(runIds.map((each) => each.value))}::text[])
        group by task_id, run_id, station_id
      ) last
      cross join lateral (
        select later.position, later.station_id, later.voice, later.move
        from task_note later
        where later.task_id = last.task_id
          and later.position > last.position
        order by later.position
        limit 1
      ) next
      where next.station_id = last.station_id
        and (next.voice = 'person' or next.move ->> 'by' = 'person')
    `);

    return new Map(
      result.rows.map((row) => [
        row.run_id,
        { taskId: TaskId.of(row.task_id), position: row.position },
      ]),
    );
  }

  async pushedHead(taskId: TaskId, repository: string): Promise<string | null> {
    const row = firstOf(
      await this.context.db
        .select({ commit: taskPushedHead.commit })
        .from(taskPushedHead)
        .where(
          and(
            eq(taskPushedHead.taskId, taskId.value),
            eq(taskPushedHead.repository, repository),
          ),
        ),
    );

    return row?.commit ?? null;
  }

  async branchOf(taskId: TaskId): Promise<HistoryTaskBranch | null> {
    const row = firstOf(
      await this.context.db
        .select({ name: task.branch, base: task.base })
        .from(task)
        .where(eq(task.id, taskId.value)),
    );

    if (!row) {
      return null;
    }

    const pushed = await this.context.db
      .select({ repository: taskPushedHead.repository })
      .from(taskPushedHead)
      .where(eq(taskPushedHead.taskId, taskId.value))
      .orderBy(asc(taskPushedHead.repository));

    return {
      name: row.name,
      base: row.base,
      repositories: pushed.map((each) => each.repository),
    };
  }

  async dismissals(taskId: TaskId): Promise<readonly Date[]> {
    const rows = await this.context.db
      .select({ approval: taskNote.approval })
      .from(taskNote)
      .where(
        and(
          eq(taskNote.taskId, taskId.value),
          sql`${taskNote.approval} ->> 'status' = 'dismissed'`,
        ),
      )
      .orderBy(asc(taskNote.position));

    return rows.flatMap(({ approval }) =>
      nonEmpty(approval?.decidedAt) ? [new Date(approval.decidedAt)] : [],
    );
  }

  async mergedPullRequests(
    taskIds: readonly TaskId[],
  ): Promise<HistoryMergedPullRequest[]> {
    if (taskIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select({
        taskId: taskPullRequest.taskId,
        url: taskPullRequest.url,
        closedAt: taskPullRequest.closedAt,
      })
      .from(taskPullRequest)
      .where(
        and(
          inArray(
            taskPullRequest.taskId,
            taskIds.map((each) => each.value),
          ),
          eq(taskPullRequest.merged, true),
          isNotNull(taskPullRequest.closedAt),
        ),
      );

    return rows.flatMap((row) =>
      row.closedAt
        ? [
            {
              taskId: TaskId.of(row.taskId),
              url: row.url,
              mergedAt: row.closedAt,
            },
          ]
        : [],
    );
  }

  async tasksMergedAt(
    stationIds: readonly StationId[],
    since: Date,
  ): Promise<HistoryMergedTask[]> {
    if (stationIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select({
        taskId: taskPullRequest.taskId,
        mergedAt: min(taskPullRequest.closedAt),
      })
      .from(taskPullRequest)
      .innerJoin(dispatch, eq(dispatch.taskId, taskPullRequest.taskId))
      .where(
        and(
          inArray(
            dispatch.stationId,
            stationIds.map((each) => each.value),
          ),
          eq(taskPullRequest.merged, true),
          gt(taskPullRequest.closedAt, since),
        ),
      )
      .groupBy(taskPullRequest.taskId);

    return rows.flatMap((row) =>
      row.mergedAt
        ? [{ taskId: TaskId.of(row.taskId), mergedAt: row.mergedAt }]
        : [],
    );
  }
}
