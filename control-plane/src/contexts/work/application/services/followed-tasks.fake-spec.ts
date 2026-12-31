import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { FollowedTasks } from '@work/application/services/followed-tasks.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

/** Every task is there, and this agent looks after it. */
export const tasksFollowedBy = (
  agent: AgentId,
  { onlyAnswers = false }: { readonly onlyAnswers?: boolean } = {},
): Pick<TaskRepository, 'find'> => ({
  find: async () =>
    partial<Task>({
      follower: SpeakingAgent.of({ id: agent.value, name: 'Juno' }),
      followerOnlyAnswers: onlyAnswers,
    }),
});

export const NO_FOLLOWED_TASKS: Pick<FollowedTasks, 'overviewToBrief'> = {
  overviewToBrief: async () => null,
};
