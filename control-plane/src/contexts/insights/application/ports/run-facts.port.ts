import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';
import type { SendBackCause } from '@insights/domain/value-objects/send-back-cause';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export type RunFactOwner =
  | {
      readonly kind: 'team';
      readonly workspaceId: WorkspaceId;
      readonly teamId: TeamId;
    }
  | { readonly kind: 'workspace'; readonly workspaceId: WorkspaceId };

export interface StoredSendBackCause {
  readonly outcomeStored: boolean;
  readonly sendBackCause: SendBackCause | null;
  readonly correctedAt: Date | null;
}

export interface RunFactPlace {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly workspaceId: WorkspaceId;
}

export interface RunFactsPort {
  lockTasks(taskIds: readonly TaskId[]): Promise<void>;

  put(facts: readonly RunFact[]): Promise<void>;

  drop(runIds: readonly RunId[]): Promise<void>;

  runsOfTasks(taskIds: readonly TaskId[]): Promise<readonly RunId[]>;

  tasksOfRuns(runIds: readonly RunId[]): Promise<readonly TaskId[]>;

  runsOf(owner: RunFactOwner): Promise<readonly RunId[]>;

  runsEndedSince(since: Date): Promise<readonly RunId[]>;

  withoutStationOutcome(
    max: number,
    exceptTasks: readonly string[],
  ): Promise<readonly RunFactPlace[]>;

  // Of these runs, each stored fact's send-back cause and correction, and whether it was stored with its station outcome.
  storedCausesAmong(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, StoredSendBackCause>>;

  differing(facts: readonly RunFact[]): Promise<readonly RunId[]>;

  workspaces(): Promise<readonly WorkspaceId[]>;
}
