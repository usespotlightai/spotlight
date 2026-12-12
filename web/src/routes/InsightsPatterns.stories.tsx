import type { Meta, StoryObj } from '@storybook/react-vite';

import { insightsPath } from '@/lib/insights';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import {
  CHECKS_PATTERN_ID,
  FIXING_PATTERN_ID,
  HAND_OFF_PATTERN_ID,
  MEMORY_PATTERN_ID,
  PATTERN_ID,
  REDISCOVERY_PATTERN_ID,
  RETRY_LOOP_PATTERN_ID,
  TOOL_CALL_PATTERN_ID,
  UNEXERCISED_REMOVAL_PATTERN_ID,
  USAGE_PATTERN_ID,
  WASTED_ORDER_PATTERN_ID,
  WATCHED_REMOVAL_PATTERN_ID,
} from '@/mocks/world/patterns';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Insights/Patterns',
  ...pageStory<{ pattern: string }>({
    at: ({ pattern }) =>
      insightsPath(SLUG, PLATFORM_ID, {
        tab: 'patterns',
        period: '30d',
        filter: { pattern },
        page: 1,
      }),
    args: { pattern: '' },
  }),
} satisfies Meta<PageArgs & { pattern: string }>;

export default meta;

export const Patterns: StoryObj<typeof meta> = {};

export const CorrectionPattern: StoryObj<typeof meta> = {
  name: 'Pattern from corrections',
  args: { pattern: PATTERN_ID },
};

export const UsagePattern: StoryObj<typeof meta> = {
  name: 'Pattern from usage',
  args: { pattern: USAGE_PATTERN_ID },
};

export const FixedPattern: StoryObj<typeof meta> = {
  name: 'Fixed pattern',
  args: { pattern: FIXING_PATTERN_ID },
};

export const HandOffBounce: StoryObj<typeof meta> = {
  name: 'Hand-off bounce',
  args: { pattern: HAND_OFF_PATTERN_ID },
};

export const ChecksFailAfterHandOver: StoryObj<typeof meta> = {
  name: 'Checks fail after hand-over',
  args: { pattern: CHECKS_PATTERN_ID },
};

export const FailingToolCall: StoryObj<typeof meta> = {
  name: 'Failing tool call',
  args: { pattern: TOOL_CALL_PATTERN_ID },
};

export const RetryLoop: StoryObj<typeof meta> = {
  name: 'Retry loop',
  args: { pattern: RETRY_LOOP_PATTERN_ID },
};

export const Rediscovery: StoryObj<typeof meta> = {
  name: 'Rediscovery',
  args: { pattern: REDISCOVERY_PATTERN_ID },
};

export const WastedOrder: StoryObj<typeof meta> = {
  name: 'Wasted order',
  args: { pattern: WASTED_ORDER_PATTERN_ID },
};

export const AboutAMemory: StoryObj<typeof meta> = {
  name: 'About a memory',
  args: { pattern: MEMORY_PATTERN_ID },
};

export const HarmWatched: StoryObj<typeof meta> = {
  name: 'Change watched for harm',
  args: { pattern: WATCHED_REMOVAL_PATTERN_ID },
};

export const HarmWatchNotExercised: StoryObj<typeof meta> = {
  name: 'Harm watch ended, not exercised',
  args: { pattern: UNEXERCISED_REMOVAL_PATTERN_ID },
};
