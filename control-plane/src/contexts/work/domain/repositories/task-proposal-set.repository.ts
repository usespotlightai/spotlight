import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';

export const TASK_PROPOSAL_SETS = Symbol('TASK_PROPOSAL_SETS');

export interface TaskProposalSetRepository {
  save(set: TaskProposalSet): Promise<void>;

  remove(set: TaskProposalSet): Promise<void>;

  find(taskId: TaskId): Promise<TaskProposalSet | null>;

  findLocked(taskId: TaskId): Promise<TaskProposalSet | null>;
}
