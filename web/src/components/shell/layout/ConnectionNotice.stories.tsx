import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { ConnectionNotice } from '@/components/shell/layout/ConnectionNotice';

const meta = {
  title: 'Shell/ConnectionNotice',
  component: ConnectionNotice,
  args: { online: false, unsent: 0 },
  decorators: [
    (Story) => (
      <div className="w-64 border-r bg-background px-3 py-2">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ConnectionNotice>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Offline: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('status')).toHaveTextContent(/^Offline$/);
  },
};

export const OfflineWithUnsentChanges: Story = {
  args: { unsent: 3 },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Offline')).toBeVisible();
    await expect(canvas.getByText('3 changes not sent yet')).toBeVisible();
  },
};

export const ServerUnreachable: Story = {
  args: { online: true, unsent: 1 },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('status')).toHaveTextContent(
      /^1 change not sent yet$/,
    );
  },
};
