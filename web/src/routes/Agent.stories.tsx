import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen } from 'storybook/test';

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
  title: 'Team/Agent/Chats',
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
      canvas.getByRole('textbox', { name: 'Plan with the agent' }),
    ).toBeVisible();
  },
};

export const SharingTraces: Story = {
  args: { arrival: 'traces' },
  play: async ({ canvas }) => {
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
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Implementation on Delivery'),
    ).toBeVisible();
  },
};

export const StartingAChat: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Plan with the agent' }),
      'Plan the retries',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Send' }));
    await expect(
      await canvas.findByRole('link', { name: /^Plan the retries/ }),
    ).toBeVisible();
  },
};

export const StartFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Plan with the agent' }),
      'Plan the retries',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Send' }));
    await expect(
      await screen.findByRole('heading', {
        name: 'Sorry, that could not be saved. Please try again.',
      }),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No chats yet')).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Loading the chats')).toBeVisible();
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
