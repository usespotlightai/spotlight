import type { Meta, StoryObj } from '@storybook/react-vite';

import { patternPath } from '@/lib/maintenance';
import { DELIVERY_ID, PLATFORM_ID, SLUG } from '@/mocks/world';
import {
  CHECKS_PATTERN_ID,
  FIXING_PATTERN_ID,
  HAND_OFF_PATTERN_ID,
  MEMORY_PATTERN_ID,
  PATTERN_ID,
  USAGE_PATTERN_ID,
} from '@/mocks/world/patterns';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Insights/Patterns/Pattern',
  ...pageStory<{ patternId: string }>({
    at: ({ patternId }) =>
      patternPath(SLUG, PLATFORM_ID, DELIVERY_ID, patternId),
    args: { patternId: PATTERN_ID },
  }),
} satisfies Meta<PageArgs & { patternId: string }>;

export default meta;

export const WaitingForTheTeam: StoryObj<typeof meta> = {
  name: 'Waiting for the team',
};

export const Fixing: StoryObj<typeof meta> = {
  args: { patternId: FIXING_PATTERN_ID },
};

export const FromUsage: StoryObj<typeof meta> = {
  name: 'From usage',
  args: { patternId: USAGE_PATTERN_ID },
};

export const HandOffBounce: StoryObj<typeof meta> = {
  name: 'Hand-off bounce',
  args: { patternId: HAND_OFF_PATTERN_ID },
};

export const ChecksFailAfterHandOver: StoryObj<typeof meta> = {
  name: 'Checks fail after hand-over',
  args: { patternId: CHECKS_PATTERN_ID },
};

export const AboutAMemory: StoryObj<typeof meta> = {
  name: 'About a memory',
  args: { patternId: MEMORY_PATTERN_ID },
};
