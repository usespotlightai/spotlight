import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { choice, type PageArgs, pageStory } from '@/stories/application';

type ChangeStackArgs = {
  readonly opened: 'none' | 'layer' | 'repository';
};

const OPENED_QUERY: Record<ChangeStackArgs['opened'], string> = {
  none: '',
  layer: '?layer=c1.l2',
  repository: '?repository=acme%2Fworker',
};

const meta = {
  title: 'Team/Runs/Change stack',
  ...pageStory<ChangeStackArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ opened }) =>
      `/w/acme/team/team_platform/runs/run_postgres_2/changes${OPENED_QUERY[opened]}`,
    args: { opened: 'none' },
    argTypes: {
      opened: choice('Opened', {
        none: 'None',
        layer: 'Second layer',
        repository: 'Second repository',
      }),
    },
  }),
} satisfies Meta<PageArgs & ChangeStackArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const opens =
  (layer: string): Story['play'] =>
  async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: layer }),
    ).toBeVisible();
  };

export const ChangeStack: Story = {
  name: 'Change stack',
  play: opens('Drop pg-native and bump pg to 8.13.1'),
};

export const SecondLayer: Story = {
  args: { opened: 'layer' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Keep microseconds on paid_at',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Check your understanding' }),
    ).toBeVisible();
  },
};

export const SecondRepository: Story = {
  args: { opened: 'repository' },
  play: opens('Bump pg to 8.13.1'),
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the change stack' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The change stack could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
