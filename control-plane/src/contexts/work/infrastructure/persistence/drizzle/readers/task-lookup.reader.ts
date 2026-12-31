import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  TaskLookupReaderPort,
  TaskLookupReading,
  TaskNoteReading,
} from '@work/application/ports/task-lookup-reader.port';
import {
  TURNING_NOTE_KINDS,
  worksOn,
} from '@work/domain/services/conversations';
import { ReviewedPullRequest } from '@work/domain/value-objects/reviewed-pull-request.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { speakingAgentOf } from '@work/infrastructure/persistence/drizzle/mappers/speaking-agent.mapper';
import {
  task,
  taskNote,
  taskPullRequest,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, asc, eq, inArray } from 'drizzle-orm';

@Injectable()
export class DrizzleTaskLookupReader implements TaskLookupReaderPort {
  constructor(private readonly context: DrizzleContext) {}

  async find(taskId: TaskId): Promise<TaskLookupReading | null> {
    const row = firstOf(
      await this.context.db
        .select({
          id: task.id,
          workspaceId: task.workspaceId,
          stationId: task.stationId,
          reviewedPullRequest: task.reviewedPullRequest,
          reviewFromOutside: task.reviewFromOutside,
          currentRunId: task.currentRunId,
        })
        .from(task)
        .where(eq(task.id, taskId.value)),
    );
    const owned = row
      ? await this.context.db
          .select({
            url: taskPullRequest.url,
            closedAt: taskPullRequest.closedAt,
          })
          .from(taskPullRequest)
          .where(eq(taskPullRequest.taskId, row.id))
          .orderBy(asc(taskPullRequest.openedAt), asc(taskPullRequest.url))
      : [];

    return row
      ? {
          id: TaskId.of(row.id),
          workspaceId: WorkspaceId.of(row.workspaceId),
          stationId: StationId.of(row.stationId),
          reviewedPullRequest: nonEmpty(row.reviewedPullRequest)
            ? ReviewedPullRequest.of(
                PullRequestUrl.of(row.reviewedPullRequest),
                { outside: row.reviewFromOutside },
              )
            : null,
          pullRequests: owned.map((each) => PullRequestUrl.of(each.url)),
          openPullRequests: owned
            .filter((each) => each.closedAt === null)
            .map((each) => PullRequestUrl.of(each.url)),
          currentRunId: nonEmpty(row.currentRunId)
            ? RunId.of(row.currentRunId)
            : null,
          working:
            nonEmpty(row.currentRunId) &&
            worksOn(true, await this.turningNotesOf(row.id)),
        }
      : null;
  }

  private turningNotesOf(taskId: string) {
    return this.context.db
      .select({ kind: taskNote.kind })
      .from(taskNote)
      .where(
        and(
          eq(taskNote.taskId, taskId),
          inArray(taskNote.kind, [...TURNING_NOTE_KINDS]),
        ),
      )
      .orderBy(asc(taskNote.position));
  }

  async notesOf(taskId: TaskId): Promise<readonly TaskNoteReading[] | null> {
    const found = firstOf(
      await this.context.db
        .select({ id: task.id })
        .from(task)
        .where(eq(task.id, taskId.value)),
    );

    if (!found) {
      return null;
    }

    const rows = await this.context.db
      .select({
        position: taskNote.position,
        voice: taskNote.voice,
        agentId: taskNote.agentId,
        agentName: taskNote.agentName,
        authorId: taskNote.authorId,
        coAuthorIds: taskNote.coAuthorIds,
        runId: taskNote.runId,
        body: taskNote.body,
      })
      .from(taskNote)
      .where(eq(taskNote.taskId, taskId.value))
      .orderBy(asc(taskNote.position));

    return rows.map((row) => ({
      position: row.position,
      voice: Voice.of({
        kind: row.voice,
        agent: speakingAgentOf(row.agentId, row.agentName),
        author: row.authorId,
        coAuthors: row.coAuthorIds,
        run: row.runId,
      }),
      body: row.body,
    }));
  }
}
