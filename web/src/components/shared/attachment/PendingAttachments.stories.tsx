import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, waitFor } from 'storybook/test';

import { PendingAttachments } from '@/components/shared/attachment/PendingAttachments';
import type { PendingAttachment } from '@/lib/attachment';

const notes = {
  key: 'notes',
  name: 'notes.txt',
  size: 2_048,
  contentType: 'text/plain',
  imageSource: null,
};

const ready: PendingAttachment = {
  ...notes,
  state: 'ready',
  id: 'attachment_notes',
  uploadedAt: Date.UTC(2026, 11, 25),
};

const meta = {
  title: 'Shared/PendingAttachments',
  component: PendingAttachments,
  args: { onRemove: fn(), className: 'p-6' },
} satisfies Meta<typeof PendingAttachments>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Uploaded: Story = {
  args: { attachments: [ready] },
  play: async ({ canvas }) => {
    await waitFor(() => expect(canvas.getByText('2 KB')).toBeVisible());
  },
};

export const NotUploadedYet: Story = {
  args: { attachments: [{ ...ready, onDevice: 'waiting' }] },
  play: async ({ canvas }) => {
    await waitFor(() =>
      expect(canvas.getByText('Not uploaded yet')).toBeVisible(),
    );
  },
};

export const NoLongerOnThisDevice: Story = {
  args: {
    attachments: [
      { ...notes, state: 'failed', problem: 'No longer on this device' },
    ],
  },
  play: async ({ canvas }) => {
    await waitFor(() =>
      expect(canvas.getByText('No longer on this device')).toBeVisible(),
    );
  },
};
