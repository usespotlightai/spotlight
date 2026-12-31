import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { LineProperties } from '@/components/features/stations/config/LineProperties';
import type { LineResponseDto } from '@/lib/api';

const LINE: LineResponseDto = {
  id: 'line_1',
  key: 'default',
  name: 'Default',
  stations: [],
  reactions: [],
  repositories: [
    {
      fullName: 'usespotlightai/spotlight',
      host: 'github',
      url: 'https://github.com/usespotlightai/spotlight',
    },
  ],
  source: null,
  defaultAgent: null,
  replayCheck: null,
  search: {
    enabled: true,
    monthlyCeiling: 50,
    canaryMonthlyCeiling: 40,
    currency: 'USD',
    ceiling: 10,
    period: '7d',
    onAlert: true,
    cooldown: '3d',
    requestsPerDay: 3,
    catastropheMargin: 0.25,
    gateTasks: 6,
    gateWaitDays: 21,
    keep: [],
  },
};

const meta = {
  title: 'Stations/LineProperties',
  component: LineProperties,
  args: { line: LINE, skills: [], tools: [] },
} satisfies Meta<typeof LineProperties>;

export default meta;

type Story = StoryObj<typeof meta>;

export const WithTools: Story = {
  args: {
    skills: ['grafana-dashboards', 'research'],
    tools: [
      {
        value: 'pull-request',
        called: 'pull-request',
        origin: 'built-in',
      },
      {
        value: 'grafana.search',
        called: 'grafana.search',
        origin: 'integration',
      },
      {
        value: 'catalog.web-search@1.1.0',
        called: 'catalog.web-search',
        origin: 'catalog',
      },
    ],
  },
  play: async ({ canvas }) => {
    const tools = await canvas.findByRole('list', { name: 'Tools' });
    await expect(tools).toBeVisible();
    await expect(within(tools).getByText('catalog.web-search')).toBeVisible();
    await expect(
      within(canvas.getByRole('list', { name: 'Skills' })).getByText(
        'research',
      ),
    ).toBeVisible();
  },
};

export const NoTools: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('list', { name: 'Repositories' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('list', { name: 'Tools' })).toBeNull();
    await expect(canvas.queryByRole('list', { name: 'Skills' })).toBeNull();
  },
};
