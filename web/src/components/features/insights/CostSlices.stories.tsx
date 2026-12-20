import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router';
import { expect, within } from 'storybook/test';

import { CostSlices } from '@/components/features/insights/CostSlices';

const repositories = Array.from({ length: 12 }, (_, at) => ({
  kind: 'repository' as const,
  key: `acme/repository-${at}`,
  amount: 12 - at,
  share: (12 - at) / 78,
  runs: at + 1,
  traced: true,
}));

const models = [
  {
    kind: 'model' as const,
    key: 'claude-sonnet-5-5',
    amount: 36,
    share: 0.72,
    runs: 30,
    traced: true,
  },
  {
    kind: 'model' as const,
    key: 'claude-haiku-5-5',
    amount: 10,
    share: 0.2,
    runs: 12,
    traced: true,
  },
  {
    kind: 'tool-models' as const,
    key: null,
    amount: 4,
    share: 0.08,
    runs: 9,
    traced: true,
  },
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

type Story = StoryObj<typeof meta>;

export const Breakdown: Story = {
  play: async ({ canvas }) => {
    const table = canvas.getByRole('list', { name: 'Spend by harness' });
    await expect(table).toBeVisible();
    await expect(within(table).getByText('claude-sonnet-5-5')).toBeVisible();
  },
};

export const ByRepository: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Repository' }));
    const table = await canvas.findByRole('list', {
      name: 'Spend by repository',
    });
    await expect(table).toBeVisible();
    await expect(within(table).getByText('acme/repository-11')).toBeVisible();
  },
};

export const NothingPriced: Story = {
  render: () => <CostSlices slicesOf={() => []} currency="USD" named={named} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Nothing priced.')).toBeVisible();
  },
};
