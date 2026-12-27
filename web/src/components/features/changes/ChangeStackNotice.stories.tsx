import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { ChangeStackNotice } from '@/components/features/changes/ChangeStackNotice';
import type { ChangeStack } from '@/lib/change-stack';
import { INVITATIONS } from '@/test/fixtures/change-stack';

const GENERATING: ChangeStack = {
  ...INVITATIONS,
  state: 'generating',
  cohorts: [],
};

const meta = {
  title: 'Team/Runs/Change stack/Notice',
  component: ChangeStackNotice,
  args: { stack: GENERATING, back: null },
} satisfies Meta<typeof ChangeStackNotice>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Generating: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/Organizing .* for review/)).toBeVisible();
  },
};

export const TakesLonger: Story = {
  args: {
    stack: {
      ...GENERATING,
      awaitingDraftSince: new Date(Date.now() - 45 * 60_000).toISOString(),
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/taking longer than usual/)).toBeVisible();
  },
};

export const NoDraftInTime: Story = {
  args: {
    stack: {
      ...GENERATING,
      state: 'failed',
      failure:
        'The session that drafts this change stack gave no usable draft within a day, so Spotlight stopped waiting.',
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/within a day/)).toBeVisible();
  },
};
