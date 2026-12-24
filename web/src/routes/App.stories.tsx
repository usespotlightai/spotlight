import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Application',
  ...pageStory({ at: '/' }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Application: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Inbox' }),
    ).toBeVisible();
    await expect(canvas.getByRole('button', { name: /^Open/ })).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: /^Resolved\s*0$/ }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Loading the inbox')).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The inbox could not be loaded.'),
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
