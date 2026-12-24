import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { addHostPath } from '@/lib/runner';
import { SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Settings/Workspace/Runners/Add a host',
  ...pageStory({
    states: ['data', 'loading'],
    at: addHostPath(SLUG),
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AddAHost: Story = {
  name: 'Add a host',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Create pool' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Wait for the host to connect' }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the pools' }),
    ).toBeVisible();
  },
};

export const ForAMember: Story = {
  name: 'For a member',
  args: { account: 'member' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Runners' }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Create pool' }),
    ).toBeNull();
  },
};

export const PoolCreated: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Create pool' }),
    );
    await expect(
      await canvas.findByRole('button', { name: 'Copy pool token' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', {
        name: 'Add the machine to the self-hosted pool',
      }),
    ).toBeVisible();
  },
};

export const CreatingAPoolFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Create pool' }),
    );
    await expect(
      await canvas.findByText(
        'Sorry, that could not be saved. Please try again.',
      ),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Copy pool token' }),
    ).toBeNull();
  },
};
