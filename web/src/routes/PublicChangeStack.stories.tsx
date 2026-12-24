import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Runs/Change stack/Public',
  ...pageStory<Pick<PageArgs, 'account'>>({
    states: ['data', 'loading', 'error'],
    at: '/w/acme/team/team_platform/runs/run_postgres_2/changes?layer=c1.l2',
    args: { account: 'signed-out' },
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Public: Story = {
  name: 'Public',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Keep microseconds on paid_at',
      }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Finish review' }),
    ).toBeNull();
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
