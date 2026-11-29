import type { Meta, StoryObj } from '@storybook/react-vite';

import { noticePath } from '@/lib/inbox';
import { SLUG } from '@/mocks/world';
import {
  PATTERN_NOTICE_ID,
  PULL_REQUEST_NOTICE_ID,
  STALLED_NOTICE_ID,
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
        [PATTERN_NOTICE_ID]: 'Correction pattern, unread',
      }),
    },
  }),
} satisfies Meta<PageArgs & NoticeArgs>;

export default meta;

export const Notices: StoryObj<typeof meta> = {};

export const CorrectionPattern: StoryObj<typeof meta> = {
  args: { notice: PATTERN_NOTICE_ID },
};
