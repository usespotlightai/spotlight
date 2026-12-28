import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { runnersPath } from '@/lib/runner';
import { secretsPath } from '@/lib/settings';
import { SLUG } from '@/mocks/world';
import { settingsWorld } from '@/mocks/world/settings';
import { choice, type PageArgs, pageStory } from '@/stories/application';
import type { Interaction } from '@/stories/interaction';

type Reach = 'received' | 'unused' | 'undeliverable' | 'nowhere';

type SecretsArgs = {
  readonly reach: Reach;
};

const SETTING = 'Set value of STAGING_LOGIN_PASSWORD';

const UNUSED =
  'No runs receive this secret because no harness profile or integration uses it.';
const UNDELIVERABLE =
  'No runner pool has egress configured to send this secret. Select the icon to view runners.';
const UNUSED_LABEL = 'No run receives it';
const TO_RUNNERS = 'No run receives it. See runners';

const rowOf = async (name: string) => {
  const row = (
    await within(
      await screen.findByRole('list', { name: 'Secrets' }),
    ).findByText(name)
  ).closest('li');
  if (!row) throw new Error(`The secret ${name} is not in a row`);
  return within(row);
};

const openSet: Interaction = async (screen, user) => {
  await user.click(await screen.findByRole('button', { name: SETTING }));
};

const set: Interaction = async (screen, user) => {
  await openSet(screen, user);
  await user.type(await screen.findByLabelText('Value'), 'staging-password');
  await user.click(screen.getByRole('button', { name: 'Save value' }));
};

const meta = {
  title: 'Settings/Workspace/Secrets',
  ...pageStory<SecretsArgs>({
    at: secretsPath(SLUG),
    args: { reach: 'received' },
    argTypes: {
      reach: choice('LINEAR_API_KEY reaches runs', {
        received: 'Yes',
        unused: 'Nothing uses it',
        undeliverable: 'No runner pool has egress',
        nowhere: 'Nothing uses it and no runner pool has egress',
      }),
    },
    world: ({ reach }) => {
      if (reach !== 'received') {
        const world = settingsWorld();
        const noEgress = reach === 'undeliverable' || reach === 'nowhere';
        const unused = reach === 'unused' || reach === 'nowhere';
        world.secrets = world.secrets.map((secret) => ({
          ...secret,
          reach: {
            usedByRuns: !unused || secret.name !== 'LINEAR_API_KEY',
            deliverable: !noEgress || secret.hosts.length === 0,
          },
        }));
      }
    },
  }),
} satisfies Meta<PageArgs & SecretsArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Secrets: Story = {
  play: async () => {
    const linear = await rowOf('LINEAR_API_KEY');
    await expect(
      linear.getByText('LINEAR_API_KEY'),
    ).toHaveAccessibleDescription(
      'Hosts: api.linear.app. Value: Change value_wo_version in Terraform.',
    );
    await expect(
      linear.getByRole('button', { name: 'Manage in Terraform' }),
    ).toBeDisabled();
    await expect(linear.queryByRole('link', { name: TO_RUNNERS })).toBeNull();
    const password = await rowOf('STAGING_LOGIN_PASSWORD');
    await expect(
      password.getByRole('button', { name: SETTING }),
    ).toHaveTextContent('Set value');
    await expect(
      (await rowOf('DEV_GITHUB_APP_KEY')).getByText('DEV_GITHUB_APP_KEY'),
    ).toHaveAccessibleDescription(
      /^Hosts: None\. Value: Set .+\. Sandbox: Harness profiles can expose the value\.$/,
    );
  },
};

export const Unused: Story = {
  args: { reach: 'unused' },
  play: async () => {
    await expect(
      await (
        await rowOf('LINEAR_API_KEY')
      ).findByRole('img', { name: UNUSED_LABEL }),
    ).toHaveAccessibleDescription(UNUSED);
    await expect(
      (await rowOf('STAGING_VIEWER_TOKEN')).queryByRole('img', {
        name: UNUSED_LABEL,
      }),
    ).toBeNull();
  },
};

export const NoEgress: Story = {
  args: { reach: 'undeliverable' },
  play: async () => {
    const toRunners = await (
      await rowOf('LINEAR_API_KEY')
    ).findByRole('link', { name: TO_RUNNERS });
    await expect(toRunners).toBeVisible();
    await expect(toRunners).toHaveAttribute('href', runnersPath(SLUG));
    await expect(toRunners).toHaveAccessibleDescription(UNDELIVERABLE);
    await expect(
      (await rowOf('DEV_GITHUB_APP_KEY')).queryByRole('link', {
        name: TO_RUNNERS,
      }),
    ).toBeNull();
  },
};

export const UnusedAndNoEgress: Story = {
  args: { reach: 'nowhere' },
  play: async () => {
    const linear = await rowOf('LINEAR_API_KEY');
    await expect(
      await linear.findByRole('link', { name: TO_RUNNERS }),
    ).toHaveAccessibleDescription(`${UNUSED} ${UNDELIVERABLE}`);
    await expect(linear.queryByRole('img', { name: UNUSED_LABEL })).toBeNull();
    await expect(
      (await rowOf('DEV_GITHUB_APP_KEY')).queryByRole('link', {
        name: TO_RUNNERS,
      }),
    ).toBeNull();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/^No secrets\./)).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'spotlight_secret' }),
    ).toHaveAttribute(
      'href',
      'https://docs.usespotlight.ai/docs/reference/terraform/secret',
    );
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading secrets' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load secrets.'),
    ).toBeVisible();
  },
};

export const ForAMember: Story = {
  name: 'For a member',
  args: { account: 'member' },
  play: async () => {
    const password = await rowOf('STAGING_LOGIN_PASSWORD');
    await expect(password.getByText('Awaiting a value')).toBeVisible();
    await expect(password.queryByRole('button')).toBeNull();
  },
};

export const SettingAValue: Story = {
  play: async ({ userEvent }) => {
    await openSet(screen, userEvent);
    const dialog = await screen.findByRole('dialog', { name: SETTING });
    await waitFor(() => expect(dialog).toBeVisible());
  },
};

export const ValueSet: Story = {
  play: async ({ userEvent }) => {
    await openSet(screen, userEvent);
    const field = await screen.findByLabelText('Value');
    await expect(field).toHaveAttribute('type', 'password');
    await userEvent.type(field, 'staging-password');
    await userEvent.click(screen.getByRole('button', { name: 'Save value' }));
    const password = await rowOf('STAGING_LOGIN_PASSWORD');
    await waitFor(() =>
      expect(password.queryByRole('button', { name: SETTING })).toBeNull(),
    );
    await expect(
      password.getByText('STAGING_LOGIN_PASSWORD'),
    ).toHaveAccessibleDescription(
      'Hosts: staging.acme.dev. Value: Set just now.',
    );
    await expect(screen.queryByText('staging-password')).toBeNull();
  },
};

export const ReplacingAValue: Story = {
  play: async ({ userEvent }) => {
    await userEvent.click(
      (await rowOf('STAGING_VIEWER_TOKEN')).getByRole('button', {
        name: 'Replace value of STAGING_VIEWER_TOKEN',
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Replace value of STAGING_VIEWER_TOKEN',
    });
    await waitFor(() => expect(dialog).toBeVisible());
  },
};

export const SettingAValueFails: Story = {
  args: { actions: 'fail' },
  play: async ({ userEvent }) => {
    await set(screen, userEvent);
    await waitFor(() =>
      expect(
        screen.getByText('Sorry, that could not be saved. Please try again.'),
      ).toBeVisible(),
    );
    const dialog = screen.getByRole('dialog', { name: SETTING });
    await waitFor(() => expect(dialog).toBeVisible());
  },
};
