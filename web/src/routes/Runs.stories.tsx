import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { api, json } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { world } from '@/mocks/world';
import { teamRunsOf } from '@/mocks/world/work';
import {
  choice,
  type PageArgs,
  pageStory,
  toggle,
} from '@/stories/application';

type RunsArgs = {
  readonly filter: 'all' | 'waiting-for-you';
  readonly nothingWaiting: boolean;
};

const ONE_PAGE = 50;

const answerEverything = () => {
  const { runs } = world();
  for (const [taskId, ofTask] of Object.entries(runs)) {
    runs[taskId] = ofTask?.map((run) => ({
      ...run,
      waitingForYou: false,
      review:
        run.review?.state === 'pending'
          ? { ...run.review, state: 'answered' }
          : run.review,
    }));
  }
};

const showFilter = (filter: string) => {
  try {
    localStorage.setItem('spotlight.run-filter', filter);
  } catch {}
};

const meta = {
  title: 'Team/Runs/All runs',
  ...pageStory<RunsArgs>({
    at: '/w/acme/team/team_platform/runs',
    args: { filter: 'all', nothingWaiting: false },
    argTypes: {
      filter: choice('Filter', {
        all: 'All',
        'waiting-for-you': 'Waiting for you',
      }),
      nothingWaiting: toggle('Nothing waiting for you'),
    },
    world: ({ filter, nothingWaiting }) => {
      showFilter(filter);
      if (nothingWaiting) {
        answerEverything();
        useHandlers(
          api.get('/teams/:teamId/runs', ({ params }) =>
            json({
              items: teamRunsOf(String(params.teamId)).slice(0, ONE_PAGE),
              next: null,
            }),
          ),
        );
      }
    },
  }),
} satisfies Meta<PageArgs & RunsArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AllRuns: Story = {
  name: 'All runs',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Flaky checkout test on CI'),
    ).toBeVisible();
  },
};

export const WaitingForYou: Story = {
  args: { filter: 'waiting-for-you' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Send Retry-After with 503 responses'),
    ).toBeVisible();
    await expect(canvas.queryByText('Flaky checkout test on CI')).toBeNull();
  },
};

export const NothingWaiting: Story = {
  name: 'Nothing waiting for you',
  args: { filter: 'waiting-for-you', nothingWaiting: true },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Nothing is waiting for you'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Show all runs' }),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No runs yet')).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the runs' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Runs could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
