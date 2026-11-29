import type { Meta, StoryObj } from '@storybook/react-vite';

import { correctionPatternPath } from '@/lib/maintenance';
import { DELIVERY_ID, PLATFORM_ID, SLUG } from '@/mocks/world';
import {
  FIXING_PATTERN_ID,
  PATTERN_ID,
} from '@/mocks/world/correction-patterns';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Insights/Patterns/Pattern',
  ...pageStory<{ patternId: string }>({
    at: ({ patternId }) =>
      correctionPatternPath(SLUG, PLATFORM_ID, DELIVERY_ID, patternId),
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
