import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { type PageArgs, pageStory, toggle } from '@/stories/application';

const INSTALLED = `/github/installed?installation_id=58213907&state=${encodeURIComponent(`${SLUG}:${PLATFORM_ID}`)}`;

type InstalledArgs = {
  readonly requested: boolean;
};

const meta = {
  title: 'Workspace/GitHub installed',
  ...pageStory<InstalledArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ requested }) =>
      requested ? `${INSTALLED}&setup_action=request` : INSTALLED,
    args: { requested: false },
    argTypes: {
      requested: toggle('Requested by a member'),
    },
  }),
} satisfies Meta<PageArgs & InstalledArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const GitHubInstalled: Story = {
  name: 'GitHub installed',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: /GitHub/, expanded: false }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Integrations' }),
    ).toBeVisible();
  },
};

export const Requested: Story = {
  args: { requested: true },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Approval requested' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Back to the team’s integrations' }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Loading the integrations'),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Integrations could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};

export const ConnectFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Sorry, the GitHub App couldn’t connect',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Back to the team’s integrations' }),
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
