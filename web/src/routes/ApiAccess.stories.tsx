import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { apiAccessPath } from '@/lib/settings';
import { SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';
import type { Interaction } from '@/stories/interaction';

const FAILED = 'Sorry, that could not be saved. Please try again.';

const openCreate: Interaction = async (screen, user) => {
  const create = await screen.findByRole('button', { name: 'Create token' });
  await waitFor(() => expect(create).toBeEnabled());
  await user.click(create);
};

const create: Interaction = async (screen, user) => {
  await openCreate(screen, user);
  await user.type(
    await screen.findByRole('textbox', { name: 'Name' }),
    'deploys',
  );
  await user.keyboard('{Enter}');
};

const askToRevoke: Interaction = async (screen, user) => {
  (
    await screen.findByRole('button', { name: 'Actions for terraform' })
  ).focus();
  await user.keyboard('{Enter}');
  await user.click(
    await screen.findByRole('menuitem', { name: 'Revoke token' }),
  );
};

const revoke: Interaction = async (screen, user) => {
  await askToRevoke(screen, user);
  await user.click(
    within(
      await screen.findByRole('dialog', { name: 'Revoke terraform?' }),
    ).getByRole('button', { name: 'Revoke token' }),
  );
};

const meta = {
  title: 'Settings/Workspace/API access',
  ...pageStory({ at: apiAccessPath(SLUG) }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const ApiAccess: Story = {
  name: 'API access',
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('terraform')).toBeVisible();
    await expect(await canvas.findByText('infra-apply')).toBeVisible();
  },
};

export const WindowTitle: Story = {
  play: async () => {
    await waitFor(() => expect(document.title).toBe('API access | Settings'));
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^No workspace tokens\./),
    ).toBeVisible();
    await expect(canvas.getByText(/^No OIDC trusts\./)).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the tokens' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('status', { name: 'Loading the OIDC trusts' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Tokens could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByText('OIDC trusts could not be loaded.'),
    ).toBeVisible();
  },
};

export const ForAMember: Story = {
  name: 'For a member',
  args: { account: 'member' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Choose an item in the list to open it.'),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('heading', { name: 'API access' }),
    ).toBeNull();
  },
};

export const CreatingAToken: Story = {
  play: async ({ userEvent }) => {
    await openCreate(screen, userEvent);
    const dialog = await screen.findByRole('dialog', {
      name: 'Create a token',
    });
    await waitFor(() => expect(dialog).toBeVisible());
  },
};

export const TokenCreated: Story = {
  play: async ({ canvas, userEvent }) => {
    await create(screen, userEvent);
    await expect(
      await canvas.findByRole('button', { name: 'I’ve copied it' }),
    ).toBeVisible();
    await expect(canvas.getByText('deploys')).toBeVisible();
  },
};

export const CreatingATokenFails: Story = {
  args: { actions: 'fail' },
  play: async ({ userEvent }) => {
    await create(screen, userEvent);
    const dialog = await screen.findByRole('dialog', {
      name: 'Create a token',
    });
    const failed = await within(dialog).findByText(FAILED);
    await waitFor(() => expect(failed).toBeVisible());
  },
};

export const RevokingAToken: Story = {
  play: async ({ userEvent }) => {
    await askToRevoke(screen, userEvent);
    const dialog = await screen.findByRole('dialog', {
      name: 'Revoke terraform?',
    });
    await waitFor(() => expect(dialog).toBeVisible());
  },
};

export const TokenRevoked: Story = {
  play: async ({ canvas, userEvent }) => {
    await revoke(screen, userEvent);
    await waitFor(() => expect(canvas.queryByText('terraform')).toBeNull());
    await expect(canvas.getByText('plans')).toBeVisible();
  },
};

export const RevokingFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await revoke(screen, userEvent);
    await waitFor(() => expect(screen.getByText(FAILED)).toBeVisible());
    await expect(canvas.getByText('terraform')).toBeVisible();
  },
};
