import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { runnersPath } from '@/lib/runner';
import { SLUG } from '@/mocks/world';
import { settingsWorld } from '@/mocks/world/settings';
import { withSpotlightPool } from '@/mocks/world/settings-runners';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type Args = PageArgs & {
  spotlightPool: 'no-runners' | 'running' | 'no-provisioner';
};

const meta = {
  title: 'Settings/Workspace/Runners',
  ...pageStory<Pick<Args, 'spotlightPool'>>({
    at: runnersPath(SLUG),
    world: ({ spotlightPool }) => {
      if (spotlightPool !== 'no-runners') {
        const world = settingsWorld();
        world.fleet = withSpotlightPool(world.fleet, {
          hasProvisioner: spotlightPool === 'running',
        });
      }
    },
    args: { spotlightPool: 'no-runners' },
    argTypes: {
      spotlightPool: choice('Spotlight pool', {
        'no-runners': 'No runners',
        running: 'Running',
        'no-provisioner': 'No platform provisioner',
      }),
    },
  }),
} satisfies Meta<Args>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Runners: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('gpu-node-3')).toBeVisible();
    await expect(canvas.getByText('Add a host')).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No hosts yet')).toBeVisible();
    await expect(canvas.getByText('Add the first host')).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the hosts' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Runners could not be loaded.'),
    ).toBeVisible();
  },
};

export const SpotlightPoolWithoutProvisioner: Story = {
  name: 'Spotlight pool without a provisioner',
  args: { spotlightPool: 'no-provisioner' },
  play: async ({ canvas, canvasElement }) => {
    await userEvent.hover(await canvas.findByText('Spotlight pool'));
    await waitFor(
      () =>
        expect(
          within(canvasElement.ownerDocument.body).getByText(
            'This deployment has no platform provisioner now, so this pool takes no new work.',
            { selector: '[data-slot="tooltip-content"]' },
          ),
        ).toBeVisible(),
      { timeout: 5000 },
    );
  },
};

export const ForAMember: Story = {
  name: 'For a member',
  args: { account: 'member' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('gpu-node-3')).toBeVisible();
    await expect(canvas.queryByText('Add a host')).toBeNull();
  },
};
