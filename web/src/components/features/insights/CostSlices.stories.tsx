import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router';

import { CostSlices } from '@/components/features/insights/CostSlices';

const repositories = Array.from({ length: 12 }, (_, at) => ({
  key: `acme/repository-${at}`,
  toolModels: false,
  amount: 12 - at,
  share: (12 - at) / 78,
  runs: at + 1,
}));

const models = [
  {
    key: 'claude-sonnet-5-5',
    toolModels: false,
    amount: 36,
    share: 0.72,
    runs: 30,
  },
  {
    key: 'claude-haiku-5-5',
    toolModels: false,
    amount: 10,
    share: 0.2,
    runs: 12,
  },
  { key: null, toolModels: true, amount: 4, share: 0.08, runs: 9 },
];

const named = (_dimension: unknown, key: string | null) => key ?? '–';

const meta = {
  title: 'Insights/CostSlices',
  decorators: [
    (Story) => (
      <MemoryRouter>
        <div className="max-w-2xl p-4">
          <Story />
        </div>
      </MemoryRouter>
    ),
  ],
  render: () => (
    <CostSlices
      slicesOf={(dimension) =>
        dimension === 'repository' ? repositories : models
      }
      currency="USD"
      named={named}
    />
  ),
} satisfies Meta;

export default meta;

export const Breakdown: StoryObj<typeof meta> = {};
