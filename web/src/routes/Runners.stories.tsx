import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { runnersPath } from '@/lib/runner';
import { SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Settings/Workspace/Runners',
  ...pageStory({ at: runnersPath(SLUG) }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Runners: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('gpu-node-3')).toBeVisible();
    await expect(canvas.getByText('Add a host')).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No hosts yet')).toBeVisible();
    await expect(canvas.getByText('Add the first host')).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the hosts' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Runners could not be loaded.'),
    ).toBeVisible();
  },
};

export const ForAMember: Story = {
  name: 'For a member',
  args: { account: 'member' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('gpu-node-3')).toBeVisible();
    await expect(canvas.queryByText('Add a host')).toBeNull();
  },
};
