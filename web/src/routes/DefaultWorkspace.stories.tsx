import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { unreachableRetryDelay } from '@/lib/server-outage';
import { type PageArgs, pageStory } from '@/stories/application';

const AFTER_ONE_RETRY = { timeout: unreachableRetryDelay(0) + 1_000 };

const meta = {
  title: 'Workspace/Default workspace',
  ...pageStory({
    states: ['data', 'error'],
    at: '/',
    scope: 'app',
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const DefaultWorkspace: Story = {
  name: 'Default workspace',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Inbox' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'Your workspaces could not be loaded.',
        undefined,
        AFTER_ONE_RETRY,
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};

export const SignedOut: Story = {
  args: { account: 'signed-out' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Log in' }),
    ).toBeVisible();
  },
};

export const NoWorkspaceYet: Story = {
  args: { account: 'no-workspace' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Create workspace' }),
    ).toBeVisible();
  },
};
