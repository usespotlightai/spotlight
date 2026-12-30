import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { CorrelationKeys } from '@work/domain/value-objects/correlation-keys.vo';
import type { IntegrationName } from '@work/domain/value-objects/integration-name.vo';
import type { Mark } from '@work/domain/value-objects/mark.vo';

export const TASK_REPOSITORY = Symbol('TASK_REPOSITORY');

/** Where a task is, for a job that reads each one on its own. */
export interface TaskPlace {
  readonly id: TaskId;
  readonly workspaceId: WorkspaceId;
}

/** Which of the tasks of all workspaces a job takes: at random, and one of each workspace before a second of any. */
export interface TaskShare {
  readonly max: number;
  readonly ofEachWorkspace: number;
  readonly exceptWorkspaces: readonly WorkspaceId[];
  readonly exceptTasks: readonly TaskId[];
}

export interface TaskRepository {
  add(task: Task): Promise<void>;

  save(task: Task): Promise<void>;

  find(id: TaskId): Promise<Task | null>;

  // Keeps the task as it is until the transaction ends. Others can read it.
  findUnchanging(id: TaskId): Promise<Task | null>;

  // Keeps others from changing or keeping the task until the transaction ends.
  findToChange(id: TaskId): Promise<Task | null>;

  remove(task: Task): Promise<void>;

  // Locks the tasks until the transaction ends.
  findByCorrelation(
    workspaceId: WorkspaceId,
    correlationKeys: CorrelationKeys,
  ): Promise<readonly Task[]>;

  // Locks the task until the transaction ends.
  owningPullRequest(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<Task | null>;

  onBranch(workspaceId: WorkspaceId, branch: Branch): Promise<Task | null>;

  linkedTo(workspaceId: WorkspaceId, blocker: TaskId): Promise<readonly Task[]>;

  blockersAmong(ids: readonly TaskId[]): Promise<readonly Task[]>;

  startingFrom(
    workspaceId: WorkspaceId,
    base: Branch,
  ): Promise<readonly Task[]>;

  reviewingPullRequest(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<Task | null>;

  reviewsOf(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<readonly Task[]>;

  holdingMark(workspaceId: WorkspaceId, mark: Mark): Promise<readonly Task[]>;

  settingUpFor(teamId: TeamId): Promise<Task | null>;

  settingUpIn(workspaceId: WorkspaceId): Promise<readonly Task[]>;

  settingUp(): Promise<readonly Task[]>;

  // Where they are, not themselves, so that one that cannot be read holds up no other.
  withTurnAnsweredBetween(
    after: Date,
    before: Date,
  ): Promise<readonly TaskPlace[]>;

  // Those whose agent had until then to answer first.
  withAgentAnswerDueBefore(
    before: Date,
    limit: number,
  ): Promise<readonly TaskPlace[]>;

  // The tasks with no run, outside a completed station, that own an open pull request opened before the time.
  waitingOnPullRequestsOpenedBefore(
    before: Date,
    share: TaskShare,
  ): Promise<readonly TaskPlace[]>;

  // The tasks with no run, reviewing nothing, outside a completed station, that pushed their branch in the window and know no pull request of their own, asked about less often as the push ages.
  pushedWithoutPullRequestBetween(
    since: Date,
    before: Date,
    share: TaskShare,
  ): Promise<readonly TaskPlace[]>;

  awaitingConnection(
    teamId: TeamId,
    personId: UserId,
    integration: IntegrationName,
  ): Promise<readonly Task[]>;
}
