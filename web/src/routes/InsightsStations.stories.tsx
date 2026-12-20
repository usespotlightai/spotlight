import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { insightsPath } from '@/lib/insights';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Insights/Stations/By station',
  ...pageStory({
    at: insightsPath(SLUG, PLATFORM_ID, {
      tab: 'stations',
      period: '30d',
      filter: {},
      page: 1,
    }),
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const ByStation: Story = {
  name: 'By station',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'By station' }),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Each station’s runs show here once/),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the stations' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The stations could not be loaded.'),
    ).toBeVisible();
  },
};
