import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';

import { noticePath } from '@/lib/inbox';
import { SLUG } from '@/mocks/world';
import {
  PATTERN_NOTICE_ID,
  PULL_REQUEST_NOTICE_ID,
  SLOW_SETUP_NOTICE_ID,
  STALLED_NOTICE_ID,
  USAGE_PATTERN_NOTICE_ID,
} from '@/mocks/world/inbox';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type NoticeArgs = {
  readonly notice: string;
};

const meta = {
  title: 'Inbox/Notices',
  ...pageStory<NoticeArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ notice }) => noticePath(SLUG, notice),
    args: { notice: STALLED_NOTICE_ID },
    argTypes: {
      notice: choice('Notice', {
        [STALLED_NOTICE_ID]: 'Advice, unread',
        [PULL_REQUEST_NOTICE_ID]: 'Pull request, read',
        [PATTERN_NOTICE_ID]: 'Pattern from corrections, unread',
        [USAGE_PATTERN_NOTICE_ID]: 'Pattern from usage, unread',
        [SLOW_SETUP_NOTICE_ID]: 'Slow setup, unread',
      }),
    },
  }),
} satisfies Meta<PageArgs & NoticeArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const PATTERN_HEADLINE =
  'People keep correcting the agents for the same thing: agents read optional settings without a null check';

const headed =
  (heading: string): Story['play'] =>
  async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: heading }),
    ).toBeVisible();
  };

export const Notices: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'The search of the Implementation station stalled on causes outside the config',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Open the station' }),
    ).toBeVisible();
  },
};

export const PullRequest: Story = {
  args: { notice: PULL_REQUEST_NOTICE_ID },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Spotlight opened a config pull request for the Implementation station',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Review the pull request' }),
    ).toBeVisible();
  },
};

export const PatternFromCorrections: Story = {
  name: 'Pattern from corrections',
  args: { notice: PATTERN_NOTICE_ID },
  play: headed(PATTERN_HEADLINE),
};

export const PatternFromUsage: Story = {
  name: 'Pattern from usage',
  args: { notice: USAGE_PATTERN_NOTICE_ID },
  play: headed('Implementation runs cost 2.6 times their baseline'),
};

export const SlowSetup: Story = {
  name: 'Slow setup',
  args: { notice: SLOW_SETUP_NOTICE_ID },
  play: headed(
    'Implementation runs spend more than 50% of their time in setup',
  ),
};

export const DismissingAPattern: Story = {
  args: { notice: PATTERN_NOTICE_ID },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Dismiss' }),
    );
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: 'Dismiss' })).toBeNull(),
    );
    await expect(
      canvas.getByRole('heading', { name: PATTERN_HEADLINE }),
    ).toBeVisible();
  },
};

export const DismissFails: Story = {
  args: { notice: PATTERN_NOTICE_ID, actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Dismiss' }),
    );
    await expect(
      await canvas.findByText('Sorry, that could not be saved.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: PATTERN_HEADLINE }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Open' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('heading', { level: 1 })).toBeNull();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The notice could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
