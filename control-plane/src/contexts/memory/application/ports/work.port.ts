import type { PlannedMemorySet } from '@memory/application/ports/planned-memory-sets.port';
import type { NothingToLearnBecause } from '@memory/domain/exceptions/nothing-to-learn.error';
import type { TaughtByNote } from '@memory/domain/services/remembering';
import type {
  RunContext,
  StationContext,
} from '@memory/domain/value-objects/run-context';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const WORK = Symbol('WORK');

export interface NamedStationContext extends StationContext {
  readonly lineName: string;
  readonly stationName: string;
}

export interface RememberedRun {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
  readonly taskId: TaskId | null;
  readonly briefed: readonly string[];
  readonly omitted: readonly string[];
  readonly trial: boolean;
  /** When the run last started, and so when its memory folder was laid out. */
  readonly startedAt: Date | null;
}

export interface LeasedRun extends RunContext {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
  readonly taskId: TaskId | null;
  readonly asOf: Date | null;
  readonly isolated: boolean;
  readonly trial: boolean;
  readonly plannedMemories: readonly PlannedMemorySet[];
}

export interface RememberedTask {
  readonly id: TaskId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId | null;
  readonly fromOutside: boolean;
}

export interface ReasonedStep {
  readonly index: number;
  readonly kind: string;
  readonly text: string;
}

export interface TaskNote {
  readonly position: number;
  readonly by: 'person' | 'world';
  readonly author: UserId | null;
  readonly text: string;
}

/** What a person of the team told the agent of a run on a task. */
export interface TaughtAnswer extends TaughtByNote {
  readonly kind: 'taught';
  readonly taskId: TaskId;
  readonly workspaceId: WorkspaceId;
}

export interface WorkPort {
  run(runId: RunId): Promise<RememberedRun | null>;

  leasedBy(runId: RunId, runner: RunnerId): Promise<LeasedRun | null>;

  workedFor(runId: RunId): Promise<RunContext | null>;

  memoryFilesRead(runId: RunId): Promise<readonly string[] | null>;

  stationContextOf(runId: RunId): Promise<NamedStationContext | null>;

  task(taskId: TaskId): Promise<RememberedTask | null>;

  reasoning(runId: RunId): Promise<readonly ReasonedStep[] | null>;

  notesOf(taskId: TaskId): Promise<readonly TaskNote[] | null>;

  /** By the reference that the agent got with it; null for one that the run's team does not have. */
  taughtTo(
    runId: RunId,
    answer: string,
  ): Promise<
    | TaughtAnswer
    | { readonly kind: 'refused'; readonly why: NothingToLearnBecause }
    | null
  >;

  harnessOf(runId: RunId): Promise<string | null>;
}
