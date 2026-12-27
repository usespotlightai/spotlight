import type {
  MergedPullRequest,
  MergedTask,
} from '@maintenance/domain/services/addressed-corrections';
import type { AnsweredStop } from '@maintenance/domain/services/outside-cause';
import type { ProducingRunCandidate } from '@maintenance/domain/services/producing-run';
import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const WORK = Symbol('MAINTENANCE_WORK');

export interface CorrectedTask {
  readonly id: TaskId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly title: string;
  // Null while it is not finished.
  readonly finishedAt: Date | null;
  readonly pullRequests: readonly {
    readonly url: string;
    readonly merged: boolean;
    readonly closed: boolean;
  }[];
}

// The branch a task's work is pushed to, the base it merges into (null for the repository's default branch), and the repositories Spotlight pushed it to.
export interface TaskBranch {
  readonly name: string;
  readonly base: string | null;
  readonly repositories: readonly string[];
}

// A task at the completed station of its line: when it was opened and completed, and its pull requests.
export interface CompletedTask {
  readonly openedAt: Date;
  readonly completedAt: Date;
  readonly pullRequests: CorrectedTask['pullRequests'];
}

export interface PersonNote {
  readonly position: number;
  readonly voice: 'person' | 'world';
  readonly author: UserId | null;
  readonly text: string;
  readonly at: Date;
  // Where the person moved the task with this note, when they did.
  readonly movedTo: StationId | null;
}

// Where a note sits: its task and its position there.
export interface NoteAt {
  readonly taskId: TaskId;
  readonly position: number;
}

export interface HandoverNote {
  readonly runId: RunId;
  readonly position: number;
  readonly text: string;
  readonly at: Date;
}

export interface CorrectedRun {
  readonly runId: RunId;
  // Null when nothing can count against it any more: the line it worked on is deleted, or is not known since its station is.
  readonly lineId: LineId | null;
  readonly stationId: StationId;
}

export interface ProducingRun extends CorrectedRun, ProducingRunCandidate {}

export interface FiledMaintenanceTask {
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly title: string;
  readonly description: string;
  readonly filedBy: UserId | null;
  /** The agent commands, as in `maintenance check`, that the description has the agent run. */
  readonly agentCommands: readonly string[];
}

export interface AwaitedHandBack {
  readonly suggest: string;
  readonly note: string;
}

export interface WorkPort {
  task(taskId: TaskId): Promise<CorrectedTask | null>;

  // Null when the task is not completed, or is gone.
  completedTask(taskId: TaskId): Promise<CompletedTask | null>;

  // What the agent suggested when it put the task to a person, while the task waits for them; null when it suggested nothing.
  handBackAwaited(taskId: TaskId): Promise<AwaitedHandBack | null>;

  taskWithPullRequest(
    workspaceId: WorkspaceId,
    pullRequest: string,
  ): Promise<TaskId | null>;

  message(taskId: TaskId, position: number): Promise<PersonNote | null>;

  // What a person said with an action on the task: their words, or the reason they gave for a move.
  saidWith(taskId: TaskId, position: number): Promise<PersonNote | null>;

  personNoteAt(
    taskId: TaskId,
    by: UserId,
    at: Date,
  ): Promise<PersonNote | null>;

  // Why the run whose question the answer at this position answers stopped, when it asked because it failed.
  stopAnswered(taskId: TaskId, position: number): Promise<AnsweredStop | null>;

  agentRunBefore(taskId: TaskId, at: Date): Promise<CorrectedRun | null>;

  // The agent runs of the task with what each committed and changed, the first ordered first.
  producingRuns(taskId: TaskId): Promise<ProducingRun[]>;

  triggersOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, RunTrigger>>;

  handoverNotes(runIds: readonly RunId[]): Promise<HandoverNote[]>;

  // What a station's run wrote in the note at this position, without what Spotlight found under it; null when no run wrote it.
  ownWordsAt(taskId: TaskId, position: number): Promise<string | null>;

  // For the runs whose work the line moved back to their station after they handed it on, with no run or person moving it: the happening the line's rule reacted to, or null where the move names none.
  lineReturnsOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, string | null>>;

  // For the runs that handed over as done and whose task the line then moved on from their station, with no run or person moving it first: the happening the line's rule reacted to, or null where the move names none.
  lineMovesAfterDoneOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, string | null>>;

  // For each run, the note that came next in its task after the run's last one, when a person wrote it or moved the task with it at the run's station, as in sending the run's work back.
  personNotesAfter(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, NoteAt>>;

  // The station the task was at when the note at this position was written: for a send-back's note, the station of the run whose work was sent back.
  noteStation(taskId: TaskId, position: number): Promise<StationId | null>;

  pushedHead(taskId: TaskId, repository: string): Promise<string | null>;

  branchOf(taskId: TaskId): Promise<TaskBranch | null>;

  file(task: FiledMaintenanceTask): Promise<TaskId>;

  note(taskId: TaskId, text: string): Promise<void>;

  taskNames(taskIds: readonly TaskId[]): Promise<ReadonlyMap<string, string>>;

  mergedPullRequests(taskIds: readonly TaskId[]): Promise<MergedPullRequest[]>;

  // The tasks with a run at one of these stations that merged a pull request after `since`, each once, at its first such merge.
  tasksMergedAt(
    stationIds: readonly StationId[],
    since: Date,
  ): Promise<MergedTask[]>;
}
