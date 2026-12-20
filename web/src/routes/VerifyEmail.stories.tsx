import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { verifyEmailPath } from '@/lib/emails';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Auth/Verify email',
  ...pageStory({
    states: ['data', 'empty'],
    at: verifyEmailPath('verification_sam'),
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const VerifyEmail: Story = {
  name: 'Verify email',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Email verified' }),
    ).toBeVisible();
    await expect(
      canvas.getByText(
        'Spotlight can now recognize you by sam@contractor.example.',
      ),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Email not verified' }),
    ).toBeVisible();
    await expect(
      canvas.getByText(
        'The verification link doesn’t work. Please send a new one from your settings.',
      ),
    ).toBeVisible();
  },
};

export const VerifyFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Email not verified' }),
    ).toBeVisible();
    await expect(
      canvas.getByText('Sorry, that could not be saved. Please try again.'),
    ).toBeVisible();
  },
};

export const SignedOut: Story = {
  args: { account: 'signed-out' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Verify your email' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Continue with GitHub' }),
    ).toBeVisible();
  },
};
