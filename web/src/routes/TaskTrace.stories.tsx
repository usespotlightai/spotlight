import type { Meta, StoryObj } from '@storybook/react-vite';

import { makeUsageUnknown } from '@/mocks/world/work';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type Usage = 'reported' | 'unknown';

type TaskTraceArgs = {
  readonly task:
    | 'task_retries'
    | 'task_billing'
    | 'task_search'
    | 'task_retry_after';
  readonly usage: Usage;
};

const meta = {
  title: 'Team/Lines/Task trace',
  ...pageStory<TaskTraceArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ task }) => `/w/acme/team/team_platform/tasks/${task}/trace`,
    args: { task: 'task_retries', usage: 'reported' },
    argTypes: {
      task: choice('Task', {
        task_retries: 'Working',
        task_billing: 'Run failed',
        task_search: 'Completed',
        task_retry_after: 'Tool models spent',
      }),
      usage: choice<Usage>('Usage', {
        reported: 'As reported',
        unknown: 'Unknown',
      }),
    },
    world: ({ usage }) => {
      if (usage === 'unknown') {
        makeUsageUnknown();
      }
    },
  }),
} satisfies Meta<PageArgs & TaskTraceArgs>;

export default meta;

export const TaskTrace: StoryObj<typeof meta> = { name: 'Task trace' };
