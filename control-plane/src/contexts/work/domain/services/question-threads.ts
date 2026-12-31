import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type {
  ChatWakeUp,
  WakeUpTrust,
} from '@work/domain/value-objects/chat-wake-up.vo';

/** What a wake-up says of the limits of its run. */
export type WakeUpLimits = Pick<
  ChatWakeUp,
  'trust' | 'onlyAnswers' | 'taskFromOutside'
>;

export const QuestionThreads = {
  // A question's thread stands in for the main chat, so its run may do by itself what the main chat may do. Otherwise text
  // from outside that the agent read there could reach all its tools here, through a task that it proposed. For a task that
  // such text led to it may only answer, and where both hold, the main chat's stricter limit does. This is decided once,
  // when the thread opens. Null when the agent does not look after the task any more, so it has nothing to do there.
  limitsFor: ({
    agent,
    task,
    main,
    trust,
    givesAView,
  }: {
    readonly agent: AgentId | null;
    readonly task: Pick<Task, 'follower' | 'followerOnlyAnswers'> | null;
    readonly main: Pick<Chat, 'hasReadTextFromOutside'> | null;
    readonly trust: WakeUpTrust;
    // Its words only advise people, so it may write them whatever the main chat has read.
    readonly givesAView: boolean;
  }): WakeUpLimits | null => {
    if (!task?.follower || !agent?.equals(task.follower.id)) {
      return null;
    }

    const taskFromOutside = task.followerOnlyAnswers;
    const mainIsLimited = main?.hasReadTextFromOutside ?? false;

    return {
      trust: taskFromOutside || mainIsLimited ? 'external' : trust,
      onlyAnswers: givesAView
        ? taskFromOutside || mainIsLimited
        : taskFromOutside && !mainIsLimited,
      taskFromOutside,
    };
  },
};
