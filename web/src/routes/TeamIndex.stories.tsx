import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { unreachableRetryDelay } from '@/lib/server-outage';
import { teamPath } from '@/lib/team';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const AFTER_ONE_RETRY = { timeout: unreachableRetryDelay(0) + 1_000 };

const meta = {
  title: 'Team/Landing',
  ...pageStory({
    states: ['data', 'error'],
    at: teamPath(SLUG, PLATFORM_ID),
    scope: 'app',
  }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Landing: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Triage' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'The workspace could not be loaded.',
        undefined,
        AFTER_ONE_RETRY,
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
