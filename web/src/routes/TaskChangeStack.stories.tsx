import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor } from 'storybook/test';

import { choice, type PageArgs, pageStory } from '@/stories/application';

type TaskChangeStackArgs = {
  readonly opened: 'run' | 'push';
};

const OPENED_QUERY: Record<TaskChangeStackArgs['opened'], string> = {
  run: '?repository=api',
  push: '?repository=worker',
};

const meta = {
  title: 'Team/Lines/Task change stack',
  ...pageStory<TaskChangeStackArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ opened }) =>
      `/w/acme/team/team_platform/tasks/task_postgres/changes${OPENED_QUERY[opened]}`,
    args: { opened: 'push' },
    argTypes: {
      opened: choice('Opened', {
        run: 'From a run',
        push: 'From a push',
      }),
    },
  }),
} satisfies Meta<PageArgs & TaskChangeStackArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const TaskChangeStack: Story = {
  name: 'Task change stack',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Bump pg to 8.13.1' }),
    ).toBeVisible();
    await expect(canvas.getByText('Pushed by maya-chen')).toBeVisible();
  },
};

export const FromARun: Story = {
  args: { opened: 'run' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Drop pg-native and bump pg to 8.13.1',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Removed since the previous stack' }),
    ).toBeVisible();
  },
};

export const Approving: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /Finish/ }),
    );
    await userEvent.click(
      await screen.findByRole('radio', { name: /^Approve/ }),
    );

    await waitFor(() =>
      expect(
        screen.getByText(
          'Covers the change shown here. If the pull request is at another commit when Spotlight posts it, it becomes a comment.',
        ),
      ).toBeVisible(),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Submit review' }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Submit review' }),
      ).toBeNull(),
    );
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the change stack' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The change stack could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
