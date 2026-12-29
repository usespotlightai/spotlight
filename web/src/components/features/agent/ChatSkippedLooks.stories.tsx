import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router';
import { expect } from 'storybook/test';

import { ChatSkippedLooks } from '@/components/features/agent/ChatSkippedLooks';

const LOGIN = { id: 'task_1', title: 'Remove the old login' };

const meta = {
  component: ChatSkippedLooks,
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
    look: { because: 'paused', tasks: [LOGIN] },
  },
} satisfies Meta<typeof ChatSkippedLooks>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Paused: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/while paused/)).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: LOGIN.title }),
    ).toHaveAttribute('href', expect.stringContaining('task_1'));
  },
};

export const SeveralAtItsCeiling: Story = {
  args: {
    look: {
      because: 'at-ceiling',
      tasks: [LOGIN, { id: 'task_2', title: 'Retry failed uploads' }],
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', {
        name: /To stay within its monthly ceiling, it didn’t look for work related to 2 completed tasks/,
      }),
    );
    await expect(
      await canvas.findByRole('link', { name: 'Retry failed uploads' }),
    ).toBeVisible();
  },
};
