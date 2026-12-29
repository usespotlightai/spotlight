import type { Decorator, Meta, StoryObj } from '@storybook/react-vite';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { expect } from 'storybook/test';

import { ChangeStackNotice } from '@/components/features/changes/ChangeStackNotice';
import type { ChangeStack } from '@/lib/change-stack';
import { StackTeamContext } from '@/lib/review-context';
import { INVITATIONS } from '@/test/fixtures/change-stack';
import { stackWait } from '@/test/fixtures/change-stack-cases';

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

const waiting = (
  waitsFor: ChangeStack['waitsFor'],
  title: string,
  words: RegExp | string,
): Story => ({
  args: { stack: { ...GENERATING, waitsFor } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(title)).toBeVisible();
    await expect(canvas.getByText(words)).toBeVisible();
    await expect(canvas.queryByText(/Organizing .* for review/)).toBeNull();
  },
});

export const WaitingForAnotherDraft = waiting(
  stackWait('shared-draft'),
  'Change stack waiting',
  'Waiting for another change stack of the same change, so Spotlight can reuse its layers.',
);

export const WaitingForItsNextTry = waiting(
  stackWait('next-try', {
    until: new Date(Date.now() + 60_000).toISOString(),
  }),
  'Change stack waiting',
  /^Spotlight didn’t get a usable draft and will try again at .+\.$/,
);

export const WaitingForAPool = waiting(
  stackWait('no-pool-has-room'),
  'Change stack waiting',
  'All compatible pools are busy or waiting for the image. This drafting run will start when a pool is ready.',
);

export const WaitingForOfflineHosts = waiting(
  stackWait('hosts-offline', {
    quiet: { hosts: ['build-box'], since: null },
  }),
  'Change stack waiting',
  'Queued. build-box is the only compatible host for this drafting run and is offline.',
);

export const AtAUsageLimit = waiting(
  stackWait('usage-limit', {
    until: new Date(Date.now() + 60 * 60_000).toISOString(),
    harness: 'claude-code',
  }),
  'Change stack on hold',
  /^Paused until .+ due to a usage limit\.$/,
);

export const CredentialRejected = waiting(
  stackWait('rejected-credential', {
    until: new Date(Date.now() + 60 * 60_000).toISOString(),
    harness: 'claude-code',
  }),
  'Change stack on hold',
  'Paused: the model provider rejected the runner’s credential.',
);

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
  },
};
