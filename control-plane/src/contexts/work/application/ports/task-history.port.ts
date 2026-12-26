import type { RunEndingCauseContract } from '@runs/application/contracts/run-failure.contract';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const TASK_HISTORY = Symbol('TASK_HISTORY');

export interface HistoryNote {
  readonly position: number;
  readonly kind: string;
  readonly form: string;
  readonly voice: 'station' | 'person' | 'world';
  readonly author: UserId | null;
  readonly text: string;
  // The text in its writer's own words, without what Spotlight found under a station's note (R11-P3-59).
  readonly ownWords: string;
  readonly at: Date;
  // The person who moved the task with this note, where to, and the reason they gave.
  readonly movedBy: {
    readonly who: UserId;
    readonly to: StationId;
    readonly why: string | null;
  } | null;
}

export interface OrderingNote {
  readonly runId: RunId;
  readonly position: number;
  readonly kind: string;
  readonly form: string;
  readonly voice: 'station' | 'person' | 'world';
  readonly stationId: StationId;
  readonly writtenBy: RunId | null;
}

export interface HistoryHandoverNote extends HistoryNote {
  readonly runId: RunId;
}

export interface AgentRun {
  readonly runId: RunId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly orderedAt: Date;
}

export interface HistoryPullRequestWrite {
  readonly runId: RunId;
  readonly repository: string | null;
  readonly at: Date;
}

interface HistoryPullRequest {
  readonly url: string;
  readonly merged: boolean;
  readonly closed: boolean;
}

export interface HistoryTask {
  readonly id: TaskId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly stationKind: 'backlog' | 'work' | 'completed';
  readonly title: string;
  readonly createdAt: Date;
  readonly finishedAt: Date | null;
  readonly pullRequests: readonly HistoryPullRequest[];
}

// The branch a task's work is pushed to, the base it merges into (null for the repository's default branch), and the repositories Spotlight pushed it to.
export interface HistoryTaskBranch {
  readonly name: string;
  readonly base: string | null;
  readonly repositories: readonly string[];
}

export interface HistoryMergedTask {
  readonly taskId: TaskId;
  readonly mergedAt: Date;
}

export interface HistoryMergedPullRequest extends HistoryMergedTask {
  readonly url: string;
}

// Where a note sits: its task and its position there.
export interface HistoryNoteAt {
  readonly taskId: TaskId;
  readonly position: number;
}

export interface TaskHistoryPort {
  task(taskId: TaskId): Promise<HistoryTask | null>;

  note(taskId: TaskId, position: number): Promise<HistoryNote | null>;

  // The station the task was at when the note at this position was written, or null when there is no such note.
  noteStation(taskId: TaskId, position: number): Promise<StationId | null>;

  // Why the run whose question the answer at this position answers stopped, as Runs says, when it asked because it failed.
  stopAnswered(
    taskId: TaskId,
    position: number,
  ): Promise<RunEndingCauseContract | null>;

  personNoteAt(
    taskId: TaskId,
    by: UserId,
    at: Date,
  ): Promise<HistoryNote | null>;

  agentRunBefore(taskId: TaskId, at: Date): Promise<AgentRun | null>;

  // The agent runs of the task, the first ordered first.
  agentRuns(taskId: TaskId): Promise<AgentRun[]>;

  // When each agent run of the task opened a pull request or rewrote its title and description, and in which repository when it named one.
  pullRequestWrites(taskId: TaskId): Promise<HistoryPullRequestWrite[]>;

  handoverNotes(runIds: readonly RunId[]): Promise<HistoryHandoverNote[]>;

  orderedOn(runIds: readonly RunId[]): Promise<readonly OrderingNote[]>;

  // For the runs whose work the line, not a run or a person, moved back to their station after they handed it on: the happening its rule reacted to, or null where the move names none.
  lineReturnsOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, string | null>>;

  // For the runs that handed over as done, keeping the task at their station, and whose task the line, not a run or a person, then moved on from it, as for a pull request that conflicts with its base: the happening its rule reacted to, or null where the move names none.
  lineMovesAfterDoneOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, string | null>>;

  // For each run, the note that came next in its task after the run's last one, when a person wrote it or moved the task with it at the run's station, as in sending the run's work back: the note's task and position.
  personNotesAfter(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, HistoryNoteAt>>;

  pushedHead(taskId: TaskId, repository: string): Promise<string | null>;

  branchOf(taskId: TaskId): Promise<HistoryTaskBranch | null>;

  // The pull requests of these tasks that merged, each with the time it merged.
  mergedPullRequests(
    taskIds: readonly TaskId[],
  ): Promise<HistoryMergedPullRequest[]>;

  // When a person dismissed what the task asked of them, as TaskActedOn tells it with the action dismissed, the first first.
  dismissals(taskId: TaskId): Promise<readonly Date[]>;

  // The tasks with a run dispatched to one of these stations that merged a pull request after `since`, each once, at its first such merge.
  tasksMergedAt(
    stationIds: readonly StationId[],
    since: Date,
  ): Promise<HistoryMergedTask[]>;
}
