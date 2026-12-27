import type { Decorator, Meta, StoryObj } from '@storybook/react-vite';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { expect } from 'storybook/test';

import { ChangeStackNotice } from '@/components/features/changes/ChangeStackNotice';
import type { ChangeStack } from '@/lib/change-stack';
import { StackTeamContext } from '@/lib/review-context';
import { INVITATIONS } from '@/test/fixtures/change-stack';

const GENERATING: ChangeStack = {
  ...INVITATIONS,
  state: 'generating',
  cohorts: [],
};

const onTeam: Decorator = (Story) => (
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter>
      <StackTeamContext value="team_1">
        <Story />
      </StackTeamContext>
    </MemoryRouter>
  </QueryClientProvider>
);

const meta = {
  title: 'Team/Runs/Change stack/Notice',
  component: ChangeStackNotice,
  args: { stack: GENERATING, back: null },
  decorators: [onTeam],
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

const FAILED: ChangeStack = {
  ...GENERATING,
  state: 'failed',
  failure: 'Spotlight didn’t get a usable draft.',
  canGenerateAgain: true,
};

const BACK = { to: '/', label: 'Back to the task' };

export const CanGenerateAgain: Story = {
  args: { stack: FAILED, back: BACK },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('button', { name: 'Generate again' }),
    ).toBeEnabled();
    await expect(
      canvas.getByText('A new attempt uses at most one session.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Back to the task' }),
    ).toBeVisible();
  },
};

export const TooLarge: Story = {
  args: {
    stack: {
      ...FAILED,
      failure: 'The change is too large for one change stack.',
      canGenerateAgain: false,
    },
    back: BACK,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/too large/)).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Generate again' }),
    ).toBeNull();
    await expect(canvas.queryByText(/at most one session/)).toBeNull();
  },
};
