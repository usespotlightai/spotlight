import type {
  AwaitedHandBack,
  CompletedTask,
  CorrectedRun,
  CorrectedTask,
  FiledMaintenanceTask,
  HandoverNote,
  NoteAt,
  PersonNote,
  ProducingRun,
  TaskBranch,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import type {
  MergedPullRequest,
  MergedTask,
} from '@maintenance/domain/services/addressed-corrections';
import type { AnsweredStop } from '@maintenance/domain/services/outside-cause';
import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { FiledTasksPort } from '@work/application/ports/filed-tasks.port';
import type {
  AgentRun,
  HistoryMergedPullRequest,
  HistoryNote,
  OrderingNote,
  TaskHistoryPort,
} from '@work/application/ports/task-history.port';
import type { TaskRunOutputsPort } from '@work/application/ports/task-run-outputs.port';
import type { WorkTaskLookupPort } from '@work/application/ports/work-task-lookup.port';

const personNoteOf = (note: HistoryNote | null): PersonNote | null =>
  // An agent's words are the team's own work, not feedback on it.
  note && note.voice !== 'station' && note.voice !== 'agent'
    ? {
        position: note.position,
        voice: note.voice,
        author: note.author,
        text: note.text,
        at: note.at,
        movedTo: note.movedBy?.to ?? null,
      }
    : null;

const TELLING: ReadonlySet<HistoryNote['form']> = new Set([
  'words',
  'correction',
]);

// A message, or an answer in words to what an agent asked, which often asks for a change; a decision on an approval says nothing.
const saysSomething = (note: HistoryNote): boolean =>
  note.kind === 'message' ||
  (note.kind === 'answered' && TELLING.has(note.form));

const reasonOf = (note: HistoryNote): PersonNote | null => {
  const why = note.movedBy?.why?.trim();

  return note.movedBy && nonEmpty(why)
    ? {
        position: note.position,
        voice: 'person',
        author: note.movedBy.who,
        text: why,
        at: note.at,
        movedTo: note.movedBy.to,
      }
    : null;
};

const correctedRunOf = (run: AgentRun | null): CorrectedRun | null =>
  run
    ? { runId: run.runId, lineId: run.lineId, stationId: run.stationId }
    : null;

const triggerOf = (note: OrderingNote): RunTrigger => {
  if (note.kind === 'passed' && note.voice === 'station' && note.writtenBy) {
    return {
      kind: 'hand-over',
      runId: note.writtenBy,
      stationId: note.stationId,
    };
  }

  return note.voice === 'person' && TELLING.has(note.form)
    ? { kind: 'said', notePosition: note.position }
    : { kind: 'request' };
};

const mergedOf = (merged: HistoryMergedPullRequest): MergedPullRequest => ({
  taskId: merged.taskId,
  url: merged.url,
  mergedAt: merged.mergedAt,
});

export class Work implements WorkPort {
  constructor(
    private readonly history: TaskHistoryPort,
    private readonly lookup: WorkTaskLookupPort,
    private readonly filed: FiledTasksPort,
    private readonly outputs: TaskRunOutputsPort,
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
          finishedAt: task.finishedAt,
          pullRequests: task.pullRequests,
        }
      : null;
  }

  async completedTask(taskId: TaskId): Promise<CompletedTask | null> {
    const task = await this.history.task(taskId);

    return task?.stationKind === 'completed'
      ? {
          openedAt: task.createdAt,
          completedAt: task.finishedAt ?? task.createdAt,
          pullRequests: task.pullRequests,
        }
      : null;
  }

  handBackAwaited(taskId: TaskId): Promise<AwaitedHandBack | null> {
    return this.lookup.awaitedSuggestion(taskId);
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

    return note && saysSomething(note) ? personNoteOf(note) : null;
  }

  async saidWith(taskId: TaskId, position: number): Promise<PersonNote | null> {
    const note = await this.history.note(taskId, position);

    if (!note) {
      return null;
    }

    return note.voice === 'person' && TELLING.has(note.form)
      ? personNoteOf(note)
      : reasonOf(note);
  }

  async personNoteAt(
    taskId: TaskId,
    by: UserId,
    at: Date,
  ): Promise<PersonNote | null> {
    return personNoteOf(await this.history.personNoteAt(taskId, by, at));
  }

  stopAnswered(taskId: TaskId, position: number): Promise<AnsweredStop | null> {
    return this.history.stopAnswered(taskId, position);
  }

  async agentRunBefore(taskId: TaskId, at: Date): Promise<CorrectedRun | null> {
    return correctedRunOf(await this.outputs.runBefore(taskId, at));
  }

  async producingRuns(taskId: TaskId): Promise<ProducingRun[]> {
    return (await this.outputs.ofTask(taskId)).map((run) => ({
      runId: run.runId,
      lineId: run.lineId,
      stationId: run.stationId,
      orderedAt: run.orderedAt,
      heads: run.heads,
      changed: run.changed,
      pullRequestWrites: run.pullRequestWrites,
    }));
  }

  async triggersOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, RunTrigger>> {
    const notes = await this.history.orderedOn(runIds);

    return new Map(
      notes.map((note) => [note.runId.value, triggerOf(note)] as const),
    );
  }

  async handoverNotes(runIds: readonly RunId[]): Promise<HandoverNote[]> {
    return (await this.history.handoverNotes(runIds)).flatMap((note) =>
      note.voice === 'station'
        ? [
            {
              runId: note.runId,
              position: note.position,
              // The station's own words: what Spotlight found under its note is about the station's own commands (R11-P3-59).
              text: note.ownWords,
              at: note.at,
            },
          ]
        : [],
    );
  }

  async ownWordsAt(taskId: TaskId, position: number): Promise<string | null> {
    const note = await this.history.note(taskId, position);

    return note?.voice === 'station' ? note.ownWords : null;
  }

  lineReturnsOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, string | null>> {
    return this.history.lineReturnsOf(runIds);
  }

  lineMovesAfterDoneOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, string | null>> {
    return this.history.lineMovesAfterDoneOf(runIds);
  }

  personNotesAfter(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, NoteAt>> {
    return this.history.personNotesAfter(runIds);
  }

  noteStation(taskId: TaskId, position: number): Promise<StationId | null> {
    return this.history.noteStation(taskId, position);
  }

  pushedHead(taskId: TaskId, repository: string): Promise<string | null> {
    return this.history.pushedHead(taskId, repository);
  }

  branchOf(taskId: TaskId): Promise<TaskBranch | null> {
    return this.history.branchOf(taskId);
  }

  file(task: FiledMaintenanceTask): Promise<TaskId> {
    return this.filed.file(task);
  }

  async note(taskId: TaskId, text: string): Promise<void> {
    await this.filed.note(taskId, text);
  }

  async mergedPullRequests(
    taskIds: readonly TaskId[],
  ): Promise<MergedPullRequest[]> {
    return (await this.history.mergedPullRequests(taskIds)).map(mergedOf);
  }

  async tasksMergedAt(
    stationIds: readonly StationId[],
    since: Date,
  ): Promise<MergedTask[]> {
    return (await this.history.tasksMergedAt(stationIds, since)).map(
      (each) => ({ taskId: each.taskId, mergedAt: each.mergedAt }),
    );
  }
}
