import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, within } from 'storybook/test';

import { ConfigChangeOutcomeSkeleton } from '@/components/features/insights/changes/ConfigChangeOutcomeSkeleton';
import { ConfigChangeOutcomeView } from '@/components/features/insights/changes/ConfigChangeOutcomeView';
import { useTheme } from '@/hooks/useTheme';
import type { ConfigChangeOutcome } from '@/lib/config-change-outcomes';
import {
  RESTORED_MEASURES,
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
  baseline: 'previous-config',
  measures: [...WORSE_MEASURES],
};

function PanelFrame({ children }: { children: ReactNode }) {
  useTheme();

  return (
    <div className="min-h-dvh bg-background p-4">
      <div className="w-[420px] rounded-xl border-[0.5px] border-border bg-card px-4 py-4">
        {children}
      </div>
    </div>
  );
}

const meta = {
  title: 'Team/Insights/Stations/Config change outcome',
  component: ConfigChangeOutcomeView,
  decorators: [
    (Story) => (
      <PanelFrame>
        <Story />
      </PanelFrame>
    ),
  ],
  args: { outcome: closed },
} satisfies Meta<typeof ConfigChangeOutcomeView>;

export default meta;

type Story = StoryObj<typeof meta>;

const verdicts = async (
  canvasElement: HTMLElement,
  verdict: string,
  note: RegExp,
) => {
  const canvas = within(canvasElement);
  const table = canvas.getByRole('table', { name: 'Change outcome' });
  await expect(table).toBeVisible();
  await expect(within(table).getAllByText(verdict)[0]).toBeVisible();
  await expect(canvas.getByText(note)).toBeVisible();
};

export const Closed: Story = {
  play: async ({ canvasElement }) => {
    await verdicts(canvasElement, 'Worse', /^Compared with 30 runs/);
  },
};

export const NotCompared: Story = {
  args: { outcome: { ...closed, measures: [...UNCOMPARED_MEASURES] } },
  play: async ({ canvasElement }) => {
    await verdicts(
      canvasElement,
      'Not compared',
      /^Spotlight couldn’t compare this change/,
    );
  },
};

export const BroughtBackAnEarlierConfig: Story = {
  args: {
    outcome: {
      ...closed,
      baseline: 'restored-config',
      measures: [...RESTORED_MEASURES],
    },
  },
  play: async ({ canvasElement }) => {
    await verdicts(
      canvasElement,
      'No clear difference',
      /^This change restored a previous configuration/,
    );
  },
};

export const Collecting: Story = {
  args: {
    outcome: {
      ...closed,
      window: 'collecting',
      collected: 4,
      closedAt: null,
      baseline: null,
      measures: [],
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^Collected/)).toHaveTextContent(
      'Collected 4 of 10 runs',
    );
    await expect(canvas.getByText('4 of 10 runs')).toBeVisible();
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
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/^No verdict\. A newer change replaced this one after/),
    ).toHaveTextContent(
      'No verdict. A newer change replaced this one after 3 of 10 runs',
    );
    await expect(canvas.getByText('3 of 10 runs')).toBeVisible();
  },
};

export const NoOutcome: Story = {
  args: { outcome: null },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText('No outcome recorded for this change.'),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  render: () => <ConfigChangeOutcomeSkeleton />,
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('status', { name: 'Loading outcome' }),
    ).toBeVisible();
  },
};
