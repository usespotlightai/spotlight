import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { insightsPath, RUN_ENDINGS, type RunEnding } from '@/lib/insights';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { PLATFORM_LINES } from '@/mocks/world/platform';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type TracesArgs = {
  readonly station: string;
  readonly outcome: RunEnding | 'any';
};

const meta = {
  title: 'Team/Insights/Traces',
  ...pageStory<TracesArgs>({
    at: ({ station, outcome }) =>
      insightsPath(SLUG, PLATFORM_ID, {
        tab: 'traces',
        period: '30d',
        filter: {
          ...(station === 'all' ? {} : { stationId: station }),
          ...(outcome === 'any' ? {} : { outcome }),
        },
        page: 1,
      }),
    args: { station: 'all', outcome: 'any' },
    argTypes: {
      station: choice('Station', {
        all: 'Every station',
        ...Object.fromEntries(
          PLATFORM_LINES.flatMap(({ stations }) =>
            stations
              .filter(({ kind }) => kind === 'work')
              .map(({ id, name }) => [id, name]),
          ),
        ),
      }),
      outcome: choice('Outcome', {
        any: 'Any outcome',
        ...Object.fromEntries(
          RUN_ENDINGS.map((ending) => [
            ending,
            ending.charAt(0).toUpperCase() + ending.slice(1),
          ]),
        ),
      }),
    },
  }),
} satisfies Meta<PageArgs & TracesArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const traced = (args: Partial<TracesArgs>, filter: string): Story => ({
  args,
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: filter }),
    ).toBeVisible();
    const [first] = await canvas.findAllByLabelText(/^Select /);
    const title = (first.getAttribute('aria-label') ?? '').replace(
      /^Select /,
      '',
    );
    const [row] = canvas.getAllByRole('link', { name: title });
    await expect(row).toBeVisible();
  },
});

const unmatched = (args: Partial<TracesArgs>, filter: string): Story => ({
  args,
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: filter }),
    ).toBeVisible();
    await expect(await canvas.findByText('No traces match.')).toBeVisible();
  },
});

export const Traces = traced({}, 'Station: Every station');

export const AtTriage = traced(
  { station: 'station_triage' },
  'Station: Triage',
);

export const AtSpec = traced({ station: 'station_spec' }, 'Station: Spec');

export const AtImplementation = traced(
  { station: 'station_implementation' },
  'Station: Implementation',
);

export const AtCodeReview = traced(
  { station: 'station_review' },
  'Station: Code Review',
);

export const AtInvestigate = traced(
  { station: 'station_investigate' },
  'Station: Investigate',
);

export const AtMitigate = traced(
  { station: 'station_mitigate' },
  'Station: Mitigate',
);

export const Completed = traced({ outcome: 'completed' }, 'Outcome: Completed');

export const Failed = traced({ outcome: 'failed' }, 'Outcome: Failed');

export const Stopped = traced({ outcome: 'stopped' }, 'Outcome: Stopped');

export const Exhausted = unmatched(
  { outcome: 'exhausted' },
  'Outcome: Exhausted',
);

export const Cancelled = unmatched(
  { outcome: 'cancelled' },
  'Outcome: Cancelled',
);

export const Superseded = unmatched(
  { outcome: 'superseded' },
  'Outcome: Superseded',
);

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'No traces in the past 30 days. Create a task to leave one.',
      ),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the traces' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Traces could not be loaded.'),
    ).toBeVisible();
  },
};
