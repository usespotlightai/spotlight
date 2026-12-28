import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export const AGENT_TASKS_READER = Symbol('AGENT_TASKS_READER');

export interface OwnTasks {
  // Also those it accepted a moment ago, which are no tasks yet.
  readonly open: number;
  // Its latest ones, up to a limit, that no person wrote on or merged.
  readonly untouchedInARow: number;
}

// The tasks that an agent started and nobody asked for, whoever follows them now.
export interface AgentTasksReaderPort {
  ownOf(agent: AgentId, latest: number): Promise<OwnTasks>;
}
