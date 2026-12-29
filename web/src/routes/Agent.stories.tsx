import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { choice, type PageArgs, pageStory } from '@/stories/application';

const AT = '/w/acme/team/team_platform/agent';

const ARRIVALS = {
  traces: {
    traces: [
      { taskId: 'task_retries', title: 'Drain the stuck retry queues' },
      {
        taskId: 'task_billing',
        title: 'Reconcile open invoices after the retry drain',
      },
    ],
  },
  targetStation: {
    targetStation: {
      lineId: 'line_delivery',
      lineKey: 'delivery',
      lineName: 'Delivery',
      stationId: 'station_implementation',
      stationKey: 'implementation',
      stationName: 'Implementation',
    },
  },
};

type ChatsArgs = {
  readonly arrival: 'none' | keyof typeof ARRIVALS;
};

const meta = {
  title: 'Team/Agent/Without an agent',
  ...pageStory<ChatsArgs>({
    at: ({ arrival }) =>
      arrival === 'none' ? AT : { pathname: AT, state: ARRIVALS[arrival] },
    args: { arrival: 'none' },
    argTypes: {
      arrival: choice('Opened with', {
        none: 'Nothing',
        traces: 'Sharing traces',
        targetStation: 'Improving a station',
      }),
    },
  }),
} satisfies Meta<PageArgs & ChatsArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Chats: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', { name: 'Why do retries pile up?' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Create agent' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('textbox')).toBeNull();
  },
};

const nameIt = async (
  userEvent: Parameters<NonNullable<Story['play']>>[0]['userEvent'],
) => {
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Name your team’s agent' }),
  );
  await userEvent.type(dialog.getByRole('textbox', { name: 'Name' }), 'Wren');
  await userEvent.click(dialog.getByRole('button', { name: 'Create agent' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
};

export const SharingTraces: Story = {
  args: { arrival: 'traces' },
  play: async ({ canvas, userEvent }) => {
    await nameIt(userEvent);
    await expect(
      await canvas.findByText('Drain the stuck retry queues'),
    ).toBeVisible();
    await expect(
      canvas.getByText('Reconcile open invoices after the retry drain'),
    ).toBeVisible();
  },
};

export const ImprovingAStation: Story = {
  args: { arrival: 'targetStation' },
  play: async ({ canvas, userEvent }) => {
    await nameIt(userEvent);
    await expect(
      await canvas.findByText('Implementation on Delivery'),
    ).toBeVisible();
  },
};

export const NoAgentYet: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No agents yet')).toBeVisible();
    await expect(canvas.queryByRole('link', { name: 'Chats' })).toBeNull();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Loading agent')).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
