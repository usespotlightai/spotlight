import type {
  CorrectedRun,
  CorrectedTask,
  FiledMaintenanceTask,
  PassedNote,
  PersonNote,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { FiledTasksPort } from '@work/application/ports/filed-tasks.port';
import type {
  AgentRun,
  HistoryNote,
  TaskHistoryPort,
} from '@work/application/ports/task-history.port';
import type { WorkTaskLookupPort } from '@work/application/ports/work-task-lookup.port';

const personNoteOf = (note: HistoryNote | null): PersonNote | null =>
  note && note.voice !== 'station'
    ? {
        position: note.position,
        voice: note.voice,
        author: note.author,
        text: note.text,
        at: note.at,
      }
    : null;

const correctedRunOf = (run: AgentRun | null): CorrectedRun | null =>
  run
    ? { runId: run.runId, lineId: run.lineId, stationId: run.stationId }
    : null;

export class Work implements WorkPort {
  constructor(
    private readonly history: TaskHistoryPort,
    private readonly lookup: WorkTaskLookupPort,
    private readonly filed: FiledTasksPort,
  ) {}

  async task(taskId: TaskId): Promise<CorrectedTask | null> {
    const task = await this.history.task(taskId);

    return task
      ? {
          id: task.id,
          workspaceId: task.workspaceId,
          teamId: task.teamId,
          lineId: task.lineId,
          title: task.title,
          pullRequests: task.pullRequests,
        }
      : null;
  }

  async taskNames(
    taskIds: readonly TaskId[],
  ): Promise<ReadonlyMap<string, string>> {
    const tasks = await Promise.all(
      taskIds.map((each) => this.history.task(each)),
    );

    return new Map(
      tasks.flatMap((task) =>
        task ? [[task.id.value, task.title] as const] : [],
      ),
    );
  }

  async taskWithPullRequest(
    workspaceId: WorkspaceId,
    pullRequest: string,
  ): Promise<TaskId | null> {
    const task = await this.lookup.taskWithPullRequest(
      workspaceId,
      PullRequestUrl.of(pullRequest),
    );

    return task?.id ?? null;
  }

  async message(taskId: TaskId, position: number): Promise<PersonNote | null> {
    const note = await this.history.note(taskId, position);

    return note?.kind === 'message' ? personNoteOf(note) : null;
  }

  async personNoteAt(
    taskId: TaskId,
    by: UserId,
    at: Date,
  ): Promise<PersonNote | null> {
    return personNoteOf(await this.history.personNoteAt(taskId, by, at));
  }

  async agentRunBefore(taskId: TaskId, at: Date): Promise<CorrectedRun | null> {
    return correctedRunOf(await this.history.agentRunBefore(taskId, at));
  }

  async runBefore(
    taskId: TaskId,
    runId: RunId,
    at: Date,
  ): Promise<CorrectedRun | null> {
    const run = await this.history.agentRunBefore(taskId, at);

    return run?.runId.equals(runId)
      ? correctedRunOf(await this.history.agentRunBefore(taskId, run.orderedAt))
      : null;
  }

  async passedNote(taskId: TaskId, runId: RunId): Promise<PassedNote | null> {
    const note = await this.history.passedNote(taskId, runId);

    return note && note.voice === 'station'
      ? { position: note.position, text: note.text, at: note.at }
      : null;
  }

  pushedHead(taskId: TaskId, repository: string): Promise<string | null> {
    return this.history.pushedHead(taskId, repository);
  }

  file(task: FiledMaintenanceTask): Promise<TaskId> {
    return this.filed.file(task);
  }

  async note(taskId: TaskId, text: string): Promise<void> {
    await this.filed.note(taskId, text);
  }
}
