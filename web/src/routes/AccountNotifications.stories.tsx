import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';

import { notificationsPath } from '@/lib/notifications';
import { SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Settings/Account/Notifications',
  ...pageStory({ at: notificationsPath(SLUG) }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Notifications: Story = {
  name: 'Notifications',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'This browser' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('switch', { name: 'Open links in the desktop app' }),
    ).toBeVisible();
  },
};

export const OpeningLinksInTheDesktopApp: Story = {
  play: async ({ canvas, userEvent }) => {
    const opens = await canvas.findByRole('switch', {
      name: 'Open links in the desktop app',
    });
    await userEvent.click(opens);
    await expect(opens).toBeChecked();
    await waitFor(() =>
      expect(localStorage.getItem('spotlight.opens-in-desktop')).toBe('true'),
    );
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'This browser' }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', {
        name: 'Loading your notification settings',
      }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'Your notification settings could not be loaded.',
      ),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('heading', { name: 'This browser' }),
    ).toBeNull();
  },
};
