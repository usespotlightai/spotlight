import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor } from 'storybook/test';

import { ShortcutSheet } from '@/components/shell/command/ShortcutSheet';

const meta = {
  title: 'Shell/ShortcutSheet',
  component: ShortcutSheet,
  args: {
    open: true,
    onOpenChange: () => {},
  },
} satisfies Meta<typeof ShortcutSheet>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async () => {
    const sheet = await screen.findByRole('dialog', {
      name: 'Keyboard shortcuts',
    });
    await waitFor(() => expect(sheet).toBeVisible());
    await expect(
      screen.getByRole('searchbox', { name: 'Search shortcuts' }),
    ).toBeVisible();
  },
};

export const NoMatches: Story = {
  play: async ({ userEvent }) => {
    const sheet = await screen.findByRole('dialog', {
      name: 'Keyboard shortcuts',
    });
    await waitFor(() => expect(sheet).toBeVisible());
    await userEvent.type(
      screen.getByRole('searchbox', { name: 'Search shortcuts' }),
      'zzzz',
    );
    const none = await screen.findByText('No shortcuts match.');
    await waitFor(() => expect(none).toBeVisible());
  },
};

export const Closed: Story = {
  args: { open: false },
  play: async () => {
    await expect(screen.queryByRole('dialog')).toBeNull();
  },
};
