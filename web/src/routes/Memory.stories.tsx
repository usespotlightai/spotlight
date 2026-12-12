import type { Meta, StoryObj } from '@storybook/react-vite';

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

export const Memory: StoryObj<typeof meta> = {};
