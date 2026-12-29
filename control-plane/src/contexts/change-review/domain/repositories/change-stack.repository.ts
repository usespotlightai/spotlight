import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import type { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { StackInLine } from '@change-review/domain/value-objects/stack-in-line.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export interface ChangeStackRepository {
  add(stack: ChangeStack): Promise<void>;

  save(stack: ChangeStack): Promise<void>;

  find(id: ChangeStackId): Promise<ChangeStack | null>;

  /** Those of `ids`, and the other stacks of their tasks, without the changes they show. */
  inLineWith(ids: readonly ChangeStackId[]): Promise<readonly StackInLine[]>;

  ofIds(ids: readonly ChangeStackId[]): Promise<readonly ChangeStack[]>;

  ofRun(runId: RunId): Promise<readonly ChangeStack[]>;

  nextDueJob(now: Date): Promise<ChangeStack | null>;

  ofTask(taskId: TaskId): Promise<readonly ChangeStack[]>;

  ofTeam(teamId: TeamId): Promise<readonly ChangeStack[]>;

  remove(stack: ChangeStack): Promise<void>;
}
