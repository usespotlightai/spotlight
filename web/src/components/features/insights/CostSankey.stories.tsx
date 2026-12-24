import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';

import { CostSankey } from '@/components/features/insights/CostSankey';
import type { SankeyShown } from '@/lib/insights';

const shown: SankeyShown = {
  nodes: [
    { name: 'Harness default', kind: 'model' },
    { name: 'Coder', kind: 'station' },
    { name: 'Reviewer', kind: 'station' },
    {
      name: 'usespotlightai/terraform-aws-spotlight-runner-daytona',
      kind: 'repository',
    },
    { name: 'usespotlightai/spotlight', kind: 'repository' },
    { name: 'usespotlightai/docs', kind: 'repository' },
  ],
  links: [
    { source: 0, target: 1, value: 15.2 },
    { source: 0, target: 2, value: 3.98 },
    { source: 1, target: 3, value: 0.45 },
    { source: 1, target: 4, value: 14.75 },
    { source: 2, target: 5, value: 3.98 },
  ],
};

const meta = {
  title: 'Insights/CostSankey',
  component: CostSankey,
  args: { shown, currency: 'USD' },
  decorators: [
    (Story) => (
      <div className="p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CostSankey>;

export default meta;

type Story = StoryObj<typeof meta>;

const charted: Story['play'] = async ({ canvas }) => {
  const card = await canvas.findByRole('region', {
    name: /^Where the spend goes/,
  });
  const figure = await within(card).findByRole('figure');
  await waitFor(() => expect(figure).toBeVisible());
};

export const Wide: Story = { play: charted };

export const Narrow: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 800 }}>
        <Story />
      </div>
    ),
  ],
  play: charted,
};

export const AsATable: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Table' }));
    await expect(
      await canvas.findByRole('list', {
        name: 'Spend from model to station to repository',
      }),
    ).toBeVisible();
    await expect(canvas.queryByRole('figure')).toBeNull();
  },
};

export const ListWhenNarrow: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 600 }}>
        <Story />
      </div>
    ),
  ],
  play: async ({ canvas }) => {
    const [first] = await canvas.findAllByRole('list');
    await expect(first).toBeVisible();
    await expect(canvas.queryByRole('figure')).toBeNull();
  },
};
