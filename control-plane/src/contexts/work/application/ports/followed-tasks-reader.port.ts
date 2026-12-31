import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const FOLLOWED_TASKS_READER = Symbol('FOLLOWED_TASKS_READER');

// The tasks that an agent looks after, whoever opened them.
export interface FollowedTasksReaderPort {
  // Those not finished yet, from the oldest.
  openOf(agent: AgentId): Promise<readonly TaskId[]>;
}
