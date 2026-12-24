import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { insightsPath } from '@/lib/insights';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Insights/Productivity/Where work waits',
  ...pageStory({
    at: insightsPath(SLUG, PLATFORM_ID, {
      tab: 'productivity',
      period: '30d',
      filter: {},
      page: 1,
    }),
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const WhereWorkWaits: Story = {
  name: 'Where work waits',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Where tasks wait' }),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Where tasks wait shows here once/),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the flow' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The flow could not be loaded.'),
    ).toBeVisible();
  },
};
