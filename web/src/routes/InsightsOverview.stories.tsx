import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import {
  DEFAULT_PERIOD,
  type InsightsPeriod,
  insightsPath,
  PERIOD_RANGES,
} from '@/lib/insights';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type OverviewArgs = {
  readonly period: InsightsPeriod;
};

const meta = {
  title: 'Team/Insights/Overview',
  ...pageStory<OverviewArgs>({
    at: ({ period }) =>
      insightsPath(SLUG, PLATFORM_ID, {
        tab: 'overview',
        period,
        filter: {},
        page: 1,
      }),
    args: { period: DEFAULT_PERIOD },
    argTypes: {
      period: choice(
        'Period',
        Object.fromEntries(PERIOD_RANGES.map(({ id, label }) => [id, label])),
      ),
    },
  }),
} satisfies Meta<PageArgs & OverviewArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const over = (period: InsightsPeriod, label: string): Story => ({
  args: { period },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Output against cost' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Time range' }),
    ).toHaveTextContent(label);
  },
});

export const Overview: Story = over(DEFAULT_PERIOD, 'Past 30 days');

export const PastSevenDays: Story = over('7d', 'Past 7 days');

export const PastNinetyDays: Story = over('90d', 'Past 90 days');

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        /^No runs in the past 30 days\. Cost and delivery/,
      ),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the overview' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The overview could not be loaded.'),
    ).toBeVisible();
  },
};
