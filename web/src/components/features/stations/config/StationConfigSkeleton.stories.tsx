import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { StationConfigSkeleton } from '@/components/features/stations/config/StationConfigSkeleton';
import { PLATFORM_LINES } from '@/mocks/world/platform';

const DELIVERY = PLATFORM_LINES[0];

const meta = {
  title: 'Stations/StationConfigSkeleton',
  component: StationConfigSkeleton,
} satisfies Meta<typeof StationConfigSkeleton>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Loading: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Prompt' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Automatic improvement' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('textbox')).toBeNull();
  },
};

export const StationKnown: Story = {
  args: {
    line: DELIVERY,
    station: DELIVERY.stations.find(({ key }) => key === 'triage'),
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('textbox', { name: 'Agent prompt' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('list', { name: 'Repositories' }),
    ).toBeVisible();
  },
};
