import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { teamSettingsPath } from '@/lib/settings';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { type PageArgs, pageStory } from '@/stories/application';

const meta = {
  title: 'Settings/Team/Skills',
  ...pageStory({ at: teamSettingsPath(SLUG, PLATFORM_ID, 'skills') }),
} satisfies Meta<PageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Skills: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('grafana-dashboards')).toBeVisible();
    await expect(canvas.getByText('release-notes')).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/^No skills\./)).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the skills' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Skills could not be loaded.'),
    ).toBeVisible();
  },
};
