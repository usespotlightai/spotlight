import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { insightsPath } from '@/lib/insights';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Team/Insights/Stations/Config changes',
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

export const ConfigChanges: Story = {
  name: 'Config changes',
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Changes this period' }),
    ).toBeVisible();
    const [first] = await canvas.findAllByRole('button', {
      name: /^Impact of the/,
    });
    await expect(first).toHaveAttribute('aria-pressed', 'false');
  },
};

export const ImpactOpen: Story = {
  name: 'Impact open',
  play: async ({ canvas, userEvent }) => {
    const [first] = await canvas.findAllByRole('button', {
      name: /^Impact of the/,
    });
    await userEvent.click(first);
    const impact = await canvas.findByRole('complementary', {
      name: 'Change impact',
    });
    await waitFor(() => expect(impact).toBeVisible());
    await expect(first).toHaveAttribute('aria-pressed', 'true');
  },
};

export const ImpactOutsideThePeriod: Story = {
  name: 'Impact open, outside the period',
  play: async ({ canvas, userEvent }) => {
    const markers = await canvas.findAllByRole('button', {
      name: /^Impact of the/,
    });
    const oldest = markers.at(-1);
    if (!oldest) throw new Error('No config change to open');
    await userEvent.click(oldest);
    await userEvent.click(canvas.getByRole('button', { name: 'Time range' }));
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: /Past 7 days/ }),
    );
    const impact = await canvas.findByRole('complementary', {
      name: 'Change impact',
    });
    await expect(
      await within(impact).findByText('This change is outside the period.'),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        /^After the first runs, compare configuration changes and results by harness/,
      ),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading changes' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load the changes.'),
    ).toBeVisible();
  },
};
