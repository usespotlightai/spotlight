import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { insightsPath } from '@/lib/insights';
import {
  formatAuthor,
  formatState,
  PULL_REQUEST_AUTHORS,
  PULL_REQUEST_STATES,
  type PullRequestAuthor,
  type PullRequestState,
} from '@/lib/insights-pull-requests';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type PullRequestsArgs = {
  readonly author: PullRequestAuthor | 'anyone';
  readonly status: PullRequestState | 'any';
};

const meta = {
  title: 'Team/Insights/Productivity/Pull requests',
  ...pageStory<PullRequestsArgs>({
    at: ({ author, status }) =>
      insightsPath(SLUG, PLATFORM_ID, {
        tab: 'productivity',
        period: '30d',
        filter: {
          ...(author === 'anyone' ? {} : { author }),
          ...(status === 'any' ? {} : { state: status }),
        },
        page: 1,
      }),
    args: { author: 'anyone', status: 'any' },
    argTypes: {
      author: choice('Written by', {
        anyone: 'Anyone',
        ...Object.fromEntries(
          PULL_REQUEST_AUTHORS.map((author) => [author, formatAuthor(author)]),
        ),
      }),
      status: choice('Pull request state', {
        any: 'Any state',
        ...Object.fromEntries(
          PULL_REQUEST_STATES.map((state) => [state, formatState(state)]),
        ),
      }),
    },
  }),
} satisfies Meta<PageArgs & PullRequestsArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const narrowed = (args: Partial<PullRequestsArgs>, control: string): Story => ({
  args,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: 'Filter the pull requests, 1 applied',
      }),
    );
    const picked = await screen.findByRole('button', { name: control });
    await waitFor(() => expect(picked).toBeVisible());
  },
});

export const PullRequests: Story = {
  name: 'Pull requests',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Filter the pull requests' }),
    ).toBeVisible();
  },
};

export const WrittenBySpotlight = narrowed(
  { author: 'spotlight' },
  'Written by: Spotlight',
);

export const WrittenByOthersWithASpotlightReview = narrowed(
  { author: 'reviewed' },
  'Written by: Others, with a Spotlight review task',
);

export const WrittenByPeopleAlone = narrowed(
  { author: 'people' },
  'Written by: People alone',
);

export const WrittenByBotsAlone = narrowed(
  { author: 'bots' },
  'Written by: Bots alone',
);

export const Merged = narrowed({ status: 'merged' }, 'State: Merged');

export const ClosedUnmerged = narrowed(
  { status: 'closed' },
  'State: Closed unmerged',
);

export const Open = narrowed({ status: 'open' }, 'State: Open');

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await canvas.findAllByText('No pull requests in this period');
    const pullRequests = canvas.getByRole('region', { name: 'Pull requests' });
    await expect(
      within(pullRequests).getByText('No pull requests in this period'),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the pull requests' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The pull requests could not be loaded.'),
    ).toBeVisible();
  },
};
