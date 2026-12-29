import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router';
import { expect } from 'storybook/test';

import { ChatTaskEnding } from '@/components/features/agent/ChatTaskEnding';

const meta = {
  component: ChatTaskEnding,
  decorators: [
    (Story) => (
      <MemoryRouter>
        <Story />
      </MemoryRouter>
    ),
  ],
  args: {
    slug: 'acme',
    teamId: 'team_platform',
    ending: {
      taskId: 'task_1',
      title: 'Retry failed uploads',
      state: 'completed',
      pullRequests: ['https://github.com/acme/web/pull/412'],
      reason: null,
      station: null,
      by: null,
    },
  },
} satisfies Meta<typeof ChatTaskEnding>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Completed: Story = {
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('link', { name: 'Retry failed uploads' }),
    ).toHaveAttribute('href', expect.stringContaining('task_1'));
    await expect(
      canvas.getByRole('link', { name: 'acme/web#412' }),
    ).toHaveAttribute('href', 'https://github.com/acme/web/pull/412');
  },
};

export const SeveralPullRequests: Story = {
  args: {
    ending: {
      ...meta.args.ending,
      pullRequests: [
        'https://github.com/acme/web/pull/412',
        'https://github.com/acme/api/pull/98',
      ],
    },
  },
};

export const WithoutPullRequest: Story = {
  args: { ending: { ...meta.args.ending, pullRequests: [] } },
};

export const Failed: Story = {
  args: {
    ending: {
      ...meta.args.ending,
      state: 'failed',
      pullRequests: [],
      reason: 'The run took too long.',
      station: 'Build',
    },
  },
};

export const Deleted: Story = {
  args: {
    ending: { ...meta.args.ending, state: 'deleted', pullRequests: [] },
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole('link')).toBeNull();
  },
};
