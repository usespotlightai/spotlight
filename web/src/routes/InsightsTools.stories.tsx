import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { insightsPath } from '@/lib/insights';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Insights/Tools and skills/Skills and tools',
  ...pageStory({
    at: insightsPath(SLUG, PLATFORM_ID, {
      tab: 'tools',
      period: '30d',
      filter: {},
      page: 1,
    }),
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const SkillsAndTools: Story = {
  name: 'Skills and tools',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: /^MCP servers/ }),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        /^Skills read and MCP servers called show here once/,
      ),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the tools' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The tools could not be loaded.'),
    ).toBeVisible();
  },
};
