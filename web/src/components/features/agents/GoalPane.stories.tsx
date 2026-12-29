import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { type ComponentProps, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { expect, fn, screen, waitFor, within } from 'storybook/test';

import { GoalPane } from '@/components/features/agents/GoalPane';
import { PANE_CARD } from '@/components/shared/pane-card';
import { Toaster } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import { setScenario } from '@/mocks/scenario';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import {
  ACHIEVED,
  PROPOSED,
  RATE_LIMITS,
  WANTS_MORE,
  withGoal,
} from '@/mocks/world/goals';

function PaneStage(props: ComponentProps<typeof GoalPane>) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );

  return (
    <QueryClientProvider client={client}>
      <Toaster>
        <MemoryRouter>
          <div className="flex h-screen max-w-120 p-2">
            <div className={cn(PANE_CARD, 'flex-1')}>
              <GoalPane {...props} />
            </div>
          </div>
        </MemoryRouter>
      </Toaster>
    </QueryClientProvider>
  );
}

const meta = {
  component: GoalPane,
  args: {
    slug: SLUG,
    teamId: PLATFORM_ID,
    agent: { name: 'Juno' },
    goalId: RATE_LIMITS.id,
    backTo: null,
    onLeave: fn(),
  },
  beforeEach: () => {
    onlineManager.setOnline(true);
    setScenario({});
    withGoal(RATE_LIMITS);
  },
  render: (args) => <PaneStage {...args} />,
} satisfies Meta<typeof GoalPane>;

export default meta;

type Story = StoryObj<typeof meta>;

export const InProgress: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('1 of 3 tasks done')).toBeVisible();
    await expect(canvas.getByText('$41.20 of $200')).toBeVisible();
    await expect(canvas.getByText('Waits for another task')).toBeVisible();
  },
};

export const HeldUpByAMerge: Story = {
  beforeEach: () =>
    withGoal({
      ...RATE_LIMITS,
      tasks: RATE_LIMITS.tasks.map((task, at) =>
        at === 0
          ? {
              ...task,
              state: 'finished',
              openPullRequests: ['https://github.com/acme/api/pull/7'],
            }
          : task,
      ),
    }),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Awaiting merge')).toBeVisible();
    await expect(canvas.getByText('0 of 3 tasks done')).toBeVisible();
  },
};

export const Proposed: Story = {
  beforeEach: () => withGoal(PROPOSED),
  play: async ({ canvas, userEvent }) => {
    const approve = await canvas.findByRole('button', { name: 'Approve goal' });
    await waitFor(() => expect(approve).toBeEnabled());
    await userEvent.click(approve);
    await expect(await canvas.findByText('No tasks yet')).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Approve goal' }),
    ).toBeNull();
  },
};

export const ProposedToAViewer: Story = {
  beforeEach: () => withGoal({ ...PROPOSED, canDecide: false }),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'Once approved, Juno starts tasks without asking until the budget is spent. Open tasks still finish.',
      ),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Approve goal' }),
    ).toBeNull();
  },
};

export const AsksForOtherTerms: Story = {
  beforeEach: () => withGoal(WANTS_MORE),
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText('$200 → $300')).toBeVisible();
    const approve = canvas.getByRole('button', { name: 'Approve changes' });
    await waitFor(() => expect(approve).toBeEnabled());
    await userEvent.click(approve);
    await expect(await canvas.findByText('$196.40 of $300')).toBeVisible();
  },
};

export const Done: Story = {
  beforeEach: () => withGoal(ACHIEVED),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Report' }),
    ).toBeVisible();
  },
};

export const Stopping: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'More actions' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Stop goal' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Stop goal' }));
    await expect(await canvas.findByText('Stopped')).toBeVisible();
  },
};

export const StoppingFails: Story = {
  beforeEach: () => {
    setScenario({ actions: 'fail' });
    withGoal(RATE_LIMITS);
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'More actions' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Stop goal' }),
    );
    const stop = within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Stop goal',
    });
    await userEvent.click(stop);
    await waitFor(() => expect(stop).toBeEnabled());
    await expect(screen.getByRole('dialog')).toBeInTheDocument();
  },
};

export const NotFound: Story = {
  args: { goalId: 'goal_gone' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Goal not found')).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  beforeEach: () => setScenario({ state: 'error' }),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load the goal.'),
    ).toBeVisible();
  },
};
