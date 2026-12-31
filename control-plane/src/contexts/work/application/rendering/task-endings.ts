import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type {
  TaskEnding,
  TaskEndingState,
} from '@work/domain/value-objects/task-ending.vo';

const HOW: Record<TaskEndingState, string> = {
  completed: 'is completed',
  failed: 'failed',
  deleted: 'was deleted',
};

const listed = (ending: TaskEnding): string =>
  ending.pullRequests.map((each) => each.value).join(', ');

export const TaskEndings = {
  // For the agent that proposed the task. It can read this with all its tools, so it gets no text from outside.
  told(ending: TaskEnding): string {
    return [
      `From Spotlight: the task ${ending.fromOutside ? ending.task.value : `“${ending.title.value}” (${ending.task.value})`} that you proposed ${HOW[ending.state]}.`,
      ending.pullRequests.length > 0
        ? `Its pull requests: ${listed(ending)}`
        : '',
      nonEmpty(ending.reason) && !ending.fromOutside
        ? `What it said:\n\n${ending.reason}`
        : '',
      ending.state === 'deleted' && ending.by
        ? 'A person deleted it, so do not propose or start the same work again unless somebody asks.'
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  },

  // For the people in the channel of the chat.
  posted(ending: TaskEnding): string {
    return ending.pullRequests.length > 0
      ? `The task “${ending.title.value}” ${HOW[ending.state]}: ${listed(ending)}`
      : `The task “${ending.title.value}” ${HOW[ending.state]}.`;
  },
};
