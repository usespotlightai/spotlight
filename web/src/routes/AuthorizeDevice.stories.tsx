import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen } from 'storybook/test';

import { devicePath } from '@/lib/device';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type DeviceArgs = {
  readonly code: string;
};

const meta = {
  title: 'Auth/Authorize device',
  ...pageStory<DeviceArgs>({
    states: ['data', 'error'],
    at: ({ code }) => (code === '' ? '/device' : devicePath(code)),
    args: { code: 'WDJBMJHT' },
    argTypes: {
      code: choice('Code', {
        WDJBMJHT: 'Waiting for approval',
        QPRNKZ4V: 'Approved',
        HX7MCL2R: 'Denied',
        ZZZZZZZZ: 'Expired or unknown',
        '': 'Not entered',
      }),
    },
  }),
} satisfies Meta<PageArgs & DeviceArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const shows = (code: string, heading: string): Story => ({
  args: { code },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: heading }),
    ).toBeVisible();
  },
});

export const AuthorizeDevice: Story = {
  name: 'Authorize device',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Approve the Spotlight CLI?',
      }),
    ).toBeVisible();
    await expect(canvas.getByText('WDJB-MJHT')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Approve' })).toBeEnabled();
  },
};

export const Approved = shows('QPRNKZ4V', 'Spotlight CLI is logged in');

export const Denied = shows('HX7MCL2R', 'Login denied');

export const ExpiredOrUnknown: Story = {
  args: { code: 'ZZZZZZZZ' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Code doesn’t work' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Enter another code' }),
    ).toBeVisible();
  },
};

export const NotEntered: Story = {
  args: { code: '' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'Enter the code that spotlight login shows in your terminal.',
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Continue' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The code could not be loaded.'),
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
      await canvas.findByText(
        'Log in to approve the code from your terminal or editor.',
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Continue with GitHub' }),
    ).toBeVisible();
  },
};

export const Approving: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Approve' }),
    );
    await expect(
      await canvas.findByRole('heading', {
        name: 'Spotlight CLI is logged in',
      }),
    ).toBeVisible();
  },
};

export const Denying: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Deny' }));
    await expect(
      await canvas.findByRole('heading', { name: 'Login denied' }),
    ).toBeVisible();
  },
};

export const DecisionFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Approve' }),
    );
    const [toast] = await screen.findAllByText(
      'Sorry, the decision couldn’t be saved. Please try again.',
    );
    await expect(toast).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Approve the Spotlight CLI?' }),
    ).toBeVisible();
  },
};

export const EnteringACode: Story = {
  args: { code: '' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(await canvas.findByRole('textbox'), 'WDJBMJHT');
    await userEvent.click(canvas.getByRole('button', { name: 'Continue' }));
    await expect(
      await canvas.findByRole('heading', {
        name: 'Approve the Spotlight CLI?',
      }),
    ).toBeVisible();
  },
};
