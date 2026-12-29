import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { EDITOR_NAMES, type EditorApp } from '@/lib/editor';
import { api, json } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { world } from '@/mocks/world';
import { blockedBy, relatedTo } from '@/mocks/world/blocking';
import { onHoldBy } from '@/mocks/world/holds';
import { patternViewer } from '@/mocks/world/patterns';
import { MAYA, SAM } from '@/mocks/world/people';
import {
  choice,
  type PageArgs,
  pageStory,
  toggle,
} from '@/stories/application';
import { stackWait } from '@/test/fixtures/change-stack-cases';

type TaskArgs = {
  readonly task:
    | 'task_retries'
    | 'task_postgres'
    | 'task_search'
    | 'task_latency'
    | 'task_billing'
    | 'task_retry_after';
  readonly preferred: EditorApp;
  readonly hold: 'none' | 'taken' | 'yours';
  readonly finished: boolean;
  readonly blocking: 'none' | 'linked';
};

const TEAM = 'team_platform';

const finishedAtReview = (taskId: string) => {
  world().tasks[TEAM] = (world().tasks[TEAM] ?? []).map((each) =>
    each.id === taskId
      ? {
          ...each,
          awaitingReview: null,
          finished: true,
        }
      : each,
  );
};

const blockSome = () => {
  blockedBy(TEAM, 'task_billing', ['task_retries']);
  blockedBy(TEAM, 'task_tokens', ['task_rate_limits', 'task_retry_after']);
  relatedTo(TEAM, 'task_billing', ['task_search']);
  relatedTo(TEAM, 'task_search', ['task_billing']);
};

const meta = {
  title: 'Team/Lines/Task',
  ...pageStory<TaskArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ task }) => `/w/acme/team/team_platform/tasks/${task}`,
    args: {
      task: 'task_retries',
      preferred: 'vscode',
      hold: 'none',
      finished: false,
      blocking: 'none',
    },
    argTypes: {
      task: choice('Task', {
        task_retries: 'Working',
        task_postgres: 'Waiting for you',
        task_search: 'Completed',
        task_latency: 'From an integration',
        task_billing: 'Nobody assigned',
        task_retry_after: 'Tasks proposed',
      }),
      preferred: choice('Editor chosen last', EDITOR_NAMES),
      hold: choice('Hold', {
        none: 'Not on hold',
        taken: 'On hold by someone else',
        yours: 'On hold by you',
      }),
      finished: toggle('Finished at its station'),
      blocking: choice('Blocking', {
        none: 'Nothing blocks anything',
        linked: 'Tasks wait for other tasks',
      }),
    },
    world: ({ preferred, task, hold, finished, blocking }) => {
      if (blocking === 'linked') {
        blockSome();
      }
      try {
        localStorage.setItem('spotlight.editor-app', preferred);
      } catch {}
      if (hold === 'taken') {
        onHoldBy(TEAM, task, MAYA);
      }
      if (hold === 'yours') {
        onHoldBy(TEAM, task, SAM);
      }
      if (finished) {
        finishedAtReview(task);
      }
    },
  }),
} satisfies Meta<PageArgs & TaskArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const titled = async (
  canvas: Parameters<NonNullable<Story['play']>>[0]['canvas'],
  title: string,
) => {
  await expect(
    await canvas.findByRole('heading', { name: title }),
  ).toBeVisible();
};

export const Task: Story = {
  play: async ({ canvas }) => {
    await titled(canvas, 'Drain the stuck retry queues');
    await expect(
      await canvas.findByRole('heading', { name: 'Corrections' }),
    ).toBeVisible();
  },
};

export const NotOnTheTeam: Story = {
  name: 'Not on the team',
  beforeEach: () => {
    patternViewer().mayChange = false;
  },
  play: async ({ canvas }) => {
    const [retract] = await canvas.findAllByRole('button', {
      name: 'Not the agent’s fault',
      description:
        'Only members of the team and workspace admins can retract or restore its corrections.',
    });
    await expect(retract).toBeDisabled();
  },
};

export const WaitingForYou: Story = {
  args: { task: 'task_postgres' },
  play: async ({ canvas }) => {
    await titled(canvas, 'Upgrade the Postgres driver');
    await expect(
      await canvas.findByRole('link', { name: /^Pull request\s*, open$/ }),
    ).toBeVisible();
  },
};

export const ItsChangeStackWaits: Story = {
  name: 'Its change stack waits',
  args: { task: 'task_postgres' },
  beforeEach: () =>
    useHandlers(
      api.get('/teams/:teamId/tasks/:taskId/change-stack', () =>
        json({
          latest: {
            repository: 'api',
            state: 'generating',
            checkStatus: null,
            added: 61,
            removed: 4,
            waitsFor: stackWait('shared-draft'),
          },
        }),
      ),
    ),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Waiting for another change stack/),
    ).toBeVisible();
  },
};

export const Completed: Story = {
  args: { task: 'task_search' },
  play: async ({ canvas }) => {
    await titled(canvas, 'Speed up workspace search');
    await expect(await canvas.findByText('Completed')).toBeVisible();
  },
};

export const FromAnIntegration: Story = {
  args: { task: 'task_latency' },
  play: async ({ canvas }) => {
    await titled(canvas, 'p99 latency alert on the payments API');
    await expect(await canvas.findByText('Grafana')).toBeVisible();
  },
};

export const NobodyAssigned: Story = {
  args: { task: 'task_billing' },
  play: async ({ canvas }) => {
    await titled(canvas, 'Reconcile open invoices after the retry drain');
    await expect(await canvas.findByText('No assignee')).toBeVisible();
  },
};

export const ProposedTasks: Story = {
  args: { task: 'task_retry_after' },
  play: async ({ canvas }) => {
    await titled(canvas, 'Send Retry-After with 503 responses');
    const asks = await canvas.findAllByText('Create this task?');
    await expect(asks[0]).toBeVisible();
  },
};

export const CursorChosenLast: Story = {
  args: { preferred: 'cursor' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', { name: 'Open in Cursor' }),
    ).toBeVisible();
  },
};

export const EditorMenu: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Choose editor' }),
    );
    const cursor = await screen.findByRole('menuitem', {
      name: 'Open in Cursor',
    });
    await waitFor(() => expect(cursor).toBeVisible());
  },
};

export const EditorSetup: Story = {
  args: { task: 'task_search' },
  beforeEach: () => {
    const stayOnPage = (event: MouseEvent) => event.preventDefault();
    document.addEventListener('click', stayOnPage);

    return () => document.removeEventListener('click', stayOnPage);
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('link', { name: 'Open in VS Code' }),
    );
    const setup = await screen.findByText('Set up this computer');
    await waitFor(() => expect(setup).toBeVisible());
  },
};

export const Finished: Story = {
  args: { task: 'task_postgres', finished: true },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', { name: /^Pull request\s*, merged$/ }),
    ).toBeVisible();
  },
};

export const SendBackMenu: Story = {
  args: { task: 'task_postgres', finished: true },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Station' }),
    );
    const implementation = await screen.findByRole('menuitemradio', {
      name: /^Implementation/,
    });
    await waitFor(() => expect(implementation).toBeVisible());
  },
};

export const SendBack: Story = {
  args: { task: 'task_postgres', finished: true },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Station' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: /^Implementation/ }),
    );
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(
      within(dialog).getByRole('heading', {
        name: 'Send back to Implementation',
      }),
    ).toBeVisible();
  },
};

export const Held: Story = {
  args: { hold: 'taken' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.hover(await canvas.findByText('On hold'));
    await waitFor(() =>
      expect(
        screen.getAllByText(/^Maya Chen put this task on hold/).at(-1),
      ).toBeVisible(),
    );
  },
};

export const HeldByYou: Story = {
  args: { hold: 'yours' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.hover(await canvas.findByText('On hold'));
    await waitFor(() =>
      expect(
        screen.getAllByText(/^You put this task on hold/).at(-1),
      ).toBeVisible(),
    );
  },
};

export const Blocked: Story = {
  args: { task: 'task_billing', blocking: 'linked' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Blocked by' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Drain the stuck retry queues' }),
    ).toBeVisible();
  },
};

export const Blocks: Story = {
  args: { task: 'task_retries', blocking: 'linked' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Blocks' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', {
        name: 'Reconcile open invoices after the retry drain',
      }),
    ).toBeVisible();
  },
};

export const AddBlocker: Story = {
  args: { task: 'task_billing', blocking: 'linked' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Add blocker' }),
    );
    const flaky = await screen.findByRole('menuitem', {
      name: /Flaky checkout test on CI/,
    });
    await waitFor(() => expect(flaky).toBeVisible());
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading task' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load the task.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
