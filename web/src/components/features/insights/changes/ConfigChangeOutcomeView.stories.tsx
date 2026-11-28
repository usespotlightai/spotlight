import type { Meta, StoryObj } from '@storybook/react-vite';

import { ConfigChangeOutcomeSkeleton } from '@/components/features/insights/changes/ConfigChangeOutcomeSkeleton';
import { ConfigChangeOutcomeView } from '@/components/features/insights/changes/ConfigChangeOutcomeView';
import type { ConfigChangeOutcome } from '@/lib/config-change-outcomes';
import {
  SUPERSEDED_MEASURES,
  UNCOMPARED_MEASURES,
  WORSE_MEASURES,
} from '@/mocks/world/config-change-outcomes';

const closed: ConfigChangeOutcome = {
  id: 'outcome-1',
  lineId: 'line-1',
  stationId: 'station-1',
  runId: 'run-1',
  tookEffectAt: '2026-11-10T12:00:00.000Z',
  pullRequest: 'https://github.com/acme/config/pull/7',
  window: 'closed',
  collected: 10,
  windowRuns: 10,
  closedAt: '2026-11-13T12:00:00.000Z',
  measures: [...WORSE_MEASURES],
};

const meta = {
  title: 'Team/Insights/Stations/Config change outcome',
  component: ConfigChangeOutcomeView,
  decorators: [
    (Story) => (
      <div className="max-w-sm p-4">
        <Story />
      </div>
    ),
  ],
  args: { outcome: closed },
} satisfies Meta<typeof ConfigChangeOutcomeView>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const NotCompared: Story = {
  args: { outcome: { ...closed, measures: [...UNCOMPARED_MEASURES] } },
};

export const Collecting: Story = {
  args: {
    outcome: {
      ...closed,
      window: 'collecting',
      collected: 4,
      closedAt: null,
      measures: [],
    },
  },
};

export const Superseded: Story = {
  args: {
    outcome: {
      ...closed,
      window: 'superseded',
      collected: 3,
      measures: [...SUPERSEDED_MEASURES],
    },
  },
};

export const NoOutcome: Story = {
  args: { outcome: null },
};

export const Loading: Story = {
  render: () => <ConfigChangeOutcomeSkeleton />,
};
