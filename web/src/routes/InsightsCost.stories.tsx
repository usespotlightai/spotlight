import type { Meta, StoryObj } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import { act } from 'react';
import { expect, spyOn, within } from 'storybook/test';

import { insightsPath } from '@/lib/insights';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Insights/Cost',
  ...pageStory({
    at: insightsPath(SLUG, PLATFORM_ID, {
      tab: 'cost',
      period: '30d',
      filter: {},
      page: 1,
    }),
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Cost: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Where the spend goes' }),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        /^No runs in the past 30 days\. After the first runs, compare costs by harness/,
      ),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading cost' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load cost data.'),
    ).toBeVisible();
  },
};

const goOffline = async () => {
  spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await act(async () => {
    onlineManager.setOnline(false);
    window.dispatchEvent(new Event('offline'));
    await Promise.resolve();
  });
};

export const Offline: Story = {
  play: async ({ canvas }) => {
    await canvas.findByRole('heading', { name: 'Where the spend goes' });
    await goOffline();

    await expect(await canvas.findByText('Updated just now')).toBeVisible();
  },
};

export const NotSaved: Story = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByRole('heading', { name: 'Where the spend goes' });
    await goOffline();
    await userEvent.click(canvas.getByRole('button', { name: 'Time range' }));
    await userEvent.click(
      await within(document.body).findByRole('menuitemradio', {
        name: /Past 7 days/,
      }),
    );

    await expect(
      await canvas.findByText('Not saved in this browser'),
    ).toBeVisible();
  },
};
