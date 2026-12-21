import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { insightsPath } from '@/lib/insights';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Insights/Productivity/What the agents ship',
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

export const WhatTheAgentsShip: Story = {
  name: 'What the agents ship',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Review and approval' }),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await canvas.findAllByText('No pull requests in this period');
    const shipping = canvas.getByRole('region', {
      name: 'What the agents ship',
    });
    await expect(
      within(shipping).getByText('No pull requests in this period'),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', {
        name: 'Loading what the agents ship',
      }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('What the agents ship could not be loaded.'),
    ).toBeVisible();
  },
};
