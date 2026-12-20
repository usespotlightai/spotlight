import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';

import { teamSettingsPath } from '@/lib/settings';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { settingsWorld } from '@/mocks/world/settings';
import { type PageArgs, pageStory, toggle } from '@/stories/application';

type IntegrationsArgs = {
  readonly gitHubInstalled: boolean;
};

const meta = {
  title: 'Settings/Team/Integrations',
  ...pageStory<IntegrationsArgs>({
    at: teamSettingsPath(SLUG, PLATFORM_ID, 'integrations'),
    args: { gitHubInstalled: true },
    argTypes: {
      gitHubInstalled: toggle('GitHub App installed'),
    },
    world: ({ gitHubInstalled }) => {
      settingsWorld().gitHubConnected = gitHubInstalled;
    },
  }),
} satisfies Meta<PageArgs & IntegrationsArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const detailsOf = (id: string | null): HTMLElement => {
  const found = id === null ? null : document.getElementById(id);
  if (!found) throw new Error(`No details for ${id}`);
  return found;
};

const opens = (name: string, detail: string | RegExp): Story => ({
  play: async ({ canvas, userEvent }) => {
    const row = await canvas.findByRole('button', { name });
    await userEvent.click(row);
    await expect(row).toHaveAttribute('aria-expanded', 'true');
    const details = detailsOf(row.getAttribute('aria-controls'));
    await waitFor(() =>
      expect(within(details).getByText(detail)).toBeVisible(),
    );
  },
});

export const Integrations: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Linear' }),
    ).toHaveAttribute('aria-expanded', 'false');
    await expect(
      canvas.getByRole('button', { name: 'Statuspage' }),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'GitHub' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Linear' })).toBeNull();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the integrations' }),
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
  },
};

export const ForAMember: Story = {
  name: 'For a member',
  args: { account: 'member' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Waiting for an admin')).toBeVisible();
    await expect(
      canvas.queryByRole('button', {
        name: 'Actions for the team’s Linear account',
      }),
    ).toBeNull();
  },
};

export const GitHubNotInstalled: Story = {
  name: 'GitHub not installed',
  args: { gitHubInstalled: false },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Not installed on this team’s repositories'),
    ).toBeVisible();
  },
};

export const GitHub = opens(
  'GitHub',
  'Agents read code and open pull requests through it.',
);

export const Linear = opens('Linear', '@acme-bot');

export const SentryYourAccountNotConnected = opens(
  'Sentry',
  /^Not connected: Sam Rivera, Tom Becker/,
);

export const HoneycombToolsActAsTheTeam = opens('Honeycomb', 'acme-production');

export const PagerDutyReceivesEventsOnly = opens(
  'PagerDuty',
  /integrations\/pagerduty/,
);

export const StatuspageToolsUnreadable = opens(
  'Statuspage',
  /status\.acme\.dev answered 401/,
);
