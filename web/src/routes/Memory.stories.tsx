import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';

import { FOCUS_PARAM, memoryListPath } from '@/lib/memory';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { MEMORY_SEED } from '@/mocks/world/team-memories';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type MemoryArgs = {
  readonly line: string;
  readonly search: string;
  readonly opened: string;
};

const meta = {
  title: 'Team/Memory',
  ...pageStory<MemoryArgs>({
    at: ({ line, search, opened }) => {
      const path = memoryListPath(SLUG, PLATFORM_ID, {
        line: line === 'any' ? null : line,
        station: null,
        repository: null,
        search: search === 'none' ? null : search,
      });
      const query = new URLSearchParams(path.split('?')[1]);
      if (opened !== 'none') query.set(FOCUS_PARAM, opened);

      return `${path.split('?')[0]}?${query}`;
    },
    args: { line: 'any', search: 'none', opened: 'none' },
    argTypes: {
      line: choice('Line', {
        any: 'Every line',
        delivery: 'Delivery',
        incidents: 'Incidents',
      }),
      search: choice('Words', {
        none: 'None',
        retries: 'retries',
        nothing: 'No match',
      }),
      opened: choice('Opened memory', {
        none: 'None',
        ...Object.fromEntries(
          MEMORY_SEED[PLATFORM_ID]?.().map(({ key }) => [key, key]) ?? [],
        ),
      }),
    },
  }),
} satisfies Meta<PageArgs & MemoryArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const lists =
  (shown: string, hidden?: string): Story['play'] =>
  async ({ canvas }) => {
    await expect(await canvas.findByText(shown)).toBeVisible();
    if (hidden !== undefined) {
      await expect(canvas.queryByText(hidden)).toBeNull();
    }
  };

const opens = (opened: string, editable = true): Story => ({
  args: { opened },
  play: async ({ canvas }) => {
    const row = (await canvas.findByText(opened)).closest('li');
    await waitFor(() => expect(row).not.toHaveAttribute('data-clamped'));
    if (editable) {
      const edit = await canvas.findByRole('link', { name: 'Edit on GitHub' });
      await expect(row).toContainElement(edit);
      await waitFor(() => expect(edit).toBeVisible());
    } else {
      await expect(
        canvas.queryByRole('link', { name: 'Edit on GitHub' }),
      ).toBeNull();
    }
  },
});

export const Memory: Story = {
  play: lists('drain-webhook-retries-first'),
};

export const OnDelivery: Story = {
  args: { line: 'delivery' },
  play: lists(
    'delivery/restart-staging-worker',
    'incidents/investigate/clear-crash-dumps',
  ),
};

export const OnIncidents: Story = {
  args: { line: 'incidents' },
  play: lists(
    'incidents/investigate/clear-crash-dumps',
    'delivery/restart-staging-worker',
  ),
};

export const Searched: Story = {
  args: { search: 'retries' },
  play: lists('drain-webhook-retries-first', 'delivery/restart-staging-worker'),
};

export const NoMatch: Story = {
  args: { search: 'nothing' },
  play: lists('No memories match.'),
};

export const OpenedTeamMemory = opens('drain-webhook-retries-first');

export const OpenedFileMemory = opens(
  'delivery/implementation/gone-is-permanent',
);

export const OpenedRepositoryMemory = opens('delivery/restart-staging-worker');

export const OpenedTimestampPrecision = opens(
  'delivery/implementation/timestamp-precision',
);

export const OpenedSmallPullRequests = opens('delivery/small-pull-requests');

export const OpenedIncidentsMemory = opens(
  'incidents/investigate/clear-crash-dumps',
  false,
);

export const OpenedTrigramIndex = opens(
  'delivery/implementation/search-through-trigram-index',
);

export const OpenedBranchNames = opens('branch-names');

export const Empty: Story = {
  args: { state: 'empty' },
  play: lists('No memories yet'),
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the team’s memory' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The team’s memory could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
