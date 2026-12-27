import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { teamSettingsPath } from '@/lib/settings';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { settingsWorld } from '@/mocks/world/settings';
import { IN_SLACK, withSlack } from '@/mocks/world/slack';
import {
  choice,
  type PageArgs,
  pageStory,
  toggle,
} from '@/stories/application';

const SLACK = {
  'own-app': 'The team’s own app',
  guide: 'No Slack app on this Spotlight',
  'not-connected': 'Not connected',
  connected: 'Connected',
  disconnecting: 'Disconnecting',
  refused: 'Back from Slack with a problem',
};

type IntegrationsArgs = {
  readonly gitHubInstalled: boolean;
  readonly linearAdded: boolean;
  readonly slack: keyof typeof SLACK;
};

const meta = {
  title: 'Settings/Team/Integrations',
  ...pageStory<IntegrationsArgs>({
    at: ({ slack }) =>
      `${teamSettingsPath(SLUG, PLATFORM_ID, 'integrations')}${slack === 'refused' ? '?slack=other-workspace' : ''}`,
    args: { gitHubInstalled: true, linearAdded: true, slack: 'own-app' },
    argTypes: {
      gitHubInstalled: toggle('GitHub App installed'),
      linearAdded: toggle('Linear added'),
      slack: choice('Agents in Slack', SLACK),
    },
    world: ({ gitHubInstalled, linearAdded, slack }) => {
      const settings = settingsWorld();
      settings.gitHubConnected = gitHubInstalled;

      if (!linearAdded) {
        settings.integrations[PLATFORM_ID] = settings.integrations[
          PLATFORM_ID
        ]?.filter((each) => each.integration !== 'linear');
      }
      if (slack === 'guide') {
        settings.integrations[PLATFORM_ID] = settings.integrations[
          PLATFORM_ID
        ]?.filter((each) => each.integration !== 'slack');
      }
      if (slack === 'not-connected' || slack === 'refused') {
        withSlack();
      }
      if (slack === 'connected') {
        withSlack(IN_SLACK);
      }
      if (slack === 'disconnecting') {
        withSlack({ ...IN_SLACK, status: 'disconnecting' });
      }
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

// The part of a row that shows while it is closed.
const headOf = (row: HTMLElement) => {
  const head = row.closest<HTMLElement>('[data-slot="integration-head"]');
  if (!head) throw new Error('The row has no head');
  return within(head);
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
    await expect(
      await canvas.findByText('Waiting for a workspace admin'),
    ).toBeVisible();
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

export const SlackGuide: Story = {
  name: 'Slack with an app of your own',
  args: { slack: 'guide' },
  play: async ({ canvas }) => {
    await expect(
      headOf(
        await canvas.findByRole('button', { name: 'Agents in Slack' }),
      ).getByRole('link', { name: 'Open the guide' }),
    ).toBeVisible();
  },
};

export const SlackNotConnected: Story = {
  name: 'Slack not connected',
  args: { slack: 'not-connected' },
  play: async ({ canvas }) => {
    await expect(
      headOf(
        await canvas.findByRole('button', { name: 'Agents in Slack' }),
      ).getByRole('button', { name: 'Connect Slack' }),
    ).toBeVisible();
  },
};

export const SlackConnected: Story = {
  name: 'Slack connected',
  args: { slack: 'connected' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Agents in Slack' }),
    );
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Install Milo in Slack' }),
    );
    await waitFor(() =>
      expect(
        canvas.getByText('Please ask a Slack admin to allow it.'),
      ).toBeVisible(),
    );
  },
};

export const SlackDisconnecting: Story = {
  name: 'Slack disconnecting',
  args: { slack: 'disconnecting' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Disconnecting')).toBeVisible();
  },
};

export const BackFromSlackWithAProblem: Story = {
  name: 'Back from Slack with a problem',
  args: { slack: 'refused' },
  play: async () => {
    await expect(
      await screen.findByText(
        'Your agents are in another Slack workspace. Please pick that one.',
      ),
    ).toBeVisible();
  },
};

export const LinearNotAdded: Story = {
  name: 'Linear not added',
  args: { linearAdded: false },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      headOf(await canvas.findByRole('button', { name: 'Linear' })).getByRole(
        'button',
        { name: 'Connect Linear' },
      ),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Continue to Linear' }),
      ).toBeEnabled(),
    );
  },
};
