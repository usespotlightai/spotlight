import type { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import type { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ExpiredStackCheckReservation {
  readonly id: StackCheckId;
  readonly runner: RunnerId;
  readonly until: Date;
}

export interface StackCheckRepository {
  add(check: StackCheck): Promise<void>;

  save(check: StackCheck): Promise<void>;

  find(id: StackCheckId): Promise<StackCheck | null>;

  ofStack(stackId: ChangeStackId): Promise<readonly StackCheck[]>;

  ofRun(runId: RunId): Promise<readonly StackCheck[]>;

  ofTask(taskId: TaskId): Promise<readonly StackCheck[]>;

  ofTeam(teamId: TeamId): Promise<readonly StackCheck[]>;

  remove(check: StackCheck): Promise<void>;

  waiting(): Promise<readonly StackCheck[]>;

  waitingIn(workspaceId: WorkspaceId): Promise<readonly StackCheck[]>;

  // The workspaces with work that waits, is reserved for no runner, and does not back off at this time.
  workspacesWaiting(now: Date): Promise<readonly WorkspaceId[]>;

  // The waiting ones whose reservation ended: for whom and when, and not what they hold, so that one that cannot be read holds up no other.
  withExpiredReservations(
    now: Date,
  ): Promise<readonly ExpiredStackCheckReservation[]>;

  reservedFor(runner: RunnerId): Promise<readonly StackCheck[]>;
}
