import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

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

type Story = StoryObj<typeof meta>;

const traced =
  (step: RegExp): Story['play'] =>
  async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: step }),
    ).toBeVisible();
  };

export const TaskTrace: Story = {
  name: 'Task trace',
  play: traced(/^Ran queue-stats --all/),
};

export const RunFailed: Story = {
  args: { task: 'task_billing' },
  play: traced(/^Ran npm run reconcile -- --dry-run/),
};

export const Completed: Story = {
  args: { task: 'task_search' },
  play: traced(/^Ran gh pr create/),
};

export const ToolModelsSpent: Story = {
  args: { task: 'task_retry_after' },
  play: traced(/^Ran rg -n "Retry-After" src\/http/),
};

export const UsageUnknown: Story = {
  args: { usage: 'unknown' },
  play: async ({ canvas }) => {
    const unknown = await canvas.findAllByText('Cost unknown');
    await expect(unknown[0]).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the trace' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The trace could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
