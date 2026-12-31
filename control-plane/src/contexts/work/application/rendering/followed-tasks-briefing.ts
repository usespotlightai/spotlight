import { FOLLOWED_TASK_STATES } from '@work/application/rendering/followed-task-states';
import type {
  FollowedTaskOverview,
  FollowedTasksOverview,
} from '@work/application/services/followed-tasks.service';

// The agent reads this with all its tools, so it gets no title: text from outside can have led to any of them.
const told = (task: FollowedTaskOverview): string =>
  `- ${task.id} on ${task.line}, at ${task.station}: ${FOLLOWED_TASK_STATES[task.state]}${task.pullRequests.length > 0 ? `. Its pull requests: ${task.pullRequests.join(', ')}` : ''}`;

export const FollowedTasksBriefing = {
  section(overview: FollowedTasksOverview | null): string | null {
    if (!overview || overview.tasks.length === 0) {
      return null;
    }

    const { tasks, more } = overview;

    return [
      '## The tasks that you look after',
      'You look after tasks for a line, so you get their questions before people do. Approvals and connections stay with people. You wake up when a task asks you something. Do nothing for the others. This is how your open tasks stood when this conversation began.',
      tasks.map(told).join('\n'),
      `${more > 0 ? `You have ${more} more. ` : ''}See how they stand now, with their titles, under \`yours\`:`,
      '```\nspotlight tools call open-tasks\n```',
    ].join('\n\n');
  },
};
