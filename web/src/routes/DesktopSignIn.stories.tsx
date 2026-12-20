import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen } from 'storybook/test';

import { type PageArgs, pageStory, toggle } from '@/stories/application';

type DesktopSignInArgs = {
  readonly linked: boolean;
};

const meta = {
  title: 'Auth/Log in to the desktop app',
  ...pageStory<DesktopSignInArgs>({
    states: ['data'],
    at: ({ linked }) =>
      linked
        ? '/desktop/sign-in?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
        : '/desktop/sign-in',
    args: { linked: true },
    argTypes: {
      linked: toggle('Opened from the app'),
    },
  }),
} satisfies Meta<PageArgs & DesktopSignInArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const DesktopSignIn: Story = {
  name: 'Log in to the desktop app',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Opened the Spotlight app' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Open the app again' }),
    ).toBeVisible();
  },
};

export const NotOpenedFromTheApp: Story = {
  args: { linked: false },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Link doesn’t work' }),
    ).toBeVisible();
  },
};

export const SignedOut: Story = {
  args: { account: 'signed-out' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Opening GitHub…' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Continue with GitHub' }),
    ).toBeVisible();
  },
};

export const LoginDidNotFinish: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Login didn’t finish' }),
    ).toBeVisible();
  },
};

export const SignInFails: Story = {
  args: { account: 'signed-out', actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Continue with GitHub' }),
    );
    const [toast] = await screen.findAllByText(
      'Sorry, sign-in failed. Please try again.',
    );
    await expect(toast).toBeVisible();
  },
};
