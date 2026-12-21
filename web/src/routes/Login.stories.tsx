import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor } from 'storybook/test';

import { api, json } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Auth/Log in',
  ...pageStory<Record<never, never>>({
    states: ['data'],
    at: '/login',
    args: { account: 'signed-out' },
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const LogIn: Story = {
  name: 'Log in',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Welcome back. Log in to continue.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Continue with GitHub' }),
    ).toBeEnabled();
  },
};

let provider: string | null = null;

export const ContinuingWithGitHub: Story = {
  beforeEach: () => {
    provider = null;
    useHandlers(
      api.post<{ provider: string }>(
        '/auth/sign-in/social',
        async ({ request }) => {
          ({ provider } = await request.json());

          return json({
            redirect: false,
            url: 'https://github.com/login/oauth/authorize',
          });
        },
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Continue with GitHub' }),
    );
    await waitFor(() => expect(provider).toBe('github'));
  },
};

export const SignInFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Continue with GitHub' }),
    );
    await expect(
      await screen.findByText('Sorry, sign-in failed. Please try again.'),
    ).toBeVisible();
  },
};

export const AlreadyLoggedIn: Story = {
  args: { account: 'owner' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Inbox' }),
    ).toBeVisible();
  },
};
