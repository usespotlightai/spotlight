import type { Meta, StoryObj } from '@storybook/react-vite';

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

export const Notices: StoryObj<typeof meta> = {};

export const PatternFromCorrections: StoryObj<typeof meta> = {
  name: 'Pattern from corrections',
  args: { notice: PATTERN_NOTICE_ID },
};

export const PatternFromUsage: StoryObj<typeof meta> = {
  name: 'Pattern from usage',
  args: { notice: USAGE_PATTERN_NOTICE_ID },
};

export const SlowSetup: StoryObj<typeof meta> = {
  name: 'Slow setup',
  args: { notice: SLOW_SETUP_NOTICE_ID },
};
