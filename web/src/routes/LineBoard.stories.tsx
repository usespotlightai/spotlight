import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { storeBoardView } from '@/lib/board';
import { blockedBy } from '@/mocks/world/blocking';
import { onHoldBy } from '@/mocks/world/holds';
import { MAYA } from '@/mocks/world/people';
import { withPullRequests } from '@/mocks/world/task-pull-requests';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type LineBoardArgs = {
  readonly line: 'line_delivery' | 'line_incidents';
  readonly hold: 'none' | 'taken';
  readonly blocking: 'none' | 'linked';
  readonly pullRequests: 'one' | 'stacked';
};

const meta = {
  title: 'Team/Lines/Board',
  ...pageStory<LineBoardArgs>({
    at: ({ line }) => `/w/acme/team/team_platform/lines/${line}`,
    args: {
      line: 'line_delivery',
      hold: 'none',
      blocking: 'none',
      pullRequests: 'one',
    },
    argTypes: {
      line: choice('Line', {
        line_delivery: 'Delivery',
        line_incidents: 'Incidents',
      }),
      hold: choice('Hold', {
        none: 'Nothing on hold',
        taken: 'A task on hold',
      }),
      blocking: choice('Blocking', {
        none: 'Nothing blocks anything',
        linked: 'Tasks wait for other tasks',
      }),
      pullRequests: choice('Pull requests', {
        one: 'One per task',
        stacked: 'A task with a stack',
      }),
    },
    world: ({ line, hold, blocking, pullRequests }) => {
      storeBoardView(line, blocking === 'linked' ? 'backlog' : 'active');
      if (pullRequests === 'stacked') {
        withPullRequests('team_platform', 'task_retries', [
          'https://github.com/acme/api/pull/433',
          'https://github.com/acme/api/pull/434',
          'https://github.com/acme/web/pull/91',
          'https://github.com/acme/api/pull/435',
        ]);
      }
      if (blocking === 'linked') {
        blockedBy('team_platform', 'task_billing', ['task_retries']);
        blockedBy('team_platform', 'task_tokens', [
          'task_rate_limits',
          'task_retry_after',
        ]);
      }
      if (hold === 'taken') {
        onHoldBy('team_platform', 'task_retries', MAYA);
      }
    },
  }),
} satisfies Meta<PageArgs & LineBoardArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Board: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Implementation' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Drain the stuck retry queues' }),
    ).toBeVisible();
  },
};

export const Incidents: Story = {
  args: { line: 'line_incidents' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Investigate' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', {
        name: 'p99 latency alert on the payments API',
      }),
    ).toBeVisible();
  },
};

export const Held: Story = {
  args: { hold: 'taken' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('On hold')).toBeVisible();
  },
};

export const Blocked: Story = {
  args: { blocking: 'linked' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Backlog' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', {
        name: 'Reconcile open invoices after the retry drain',
      }),
    ).toBeVisible();
  },
};

export const StackedPullRequests: Story = {
  args: { pullRequests: 'stacked' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', {
        name: /^Pull request 435 in acme\/api/,
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: /^Pull request 91 in acme\/web/ }),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Add task to Triage' }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('link', { name: 'Drain the stuck retry queues' }),
    ).toBeNull();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the line' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The line could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
