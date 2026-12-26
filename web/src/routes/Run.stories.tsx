import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { hoursAgo } from '@/mocks/clock';
import { entryOf } from '@/mocks/entry';
import { world } from '@/mocks/world';
import { onHoldBy } from '@/mocks/world/holds';
import { MAYA, SAM } from '@/mocks/world/people';
import { waitingFor } from '@/mocks/world/run-progress';
import { offerSandboxes } from '@/mocks/world/settings';
import {
  choice,
  type PageArgs,
  pageStory,
  toggle,
} from '@/stories/application';

type RunArgs = {
  readonly run:
    | 'run_retries_1'
    | 'run_retries_2'
    | 'run_retries_3'
    | 'run_billing_1'
    | 'run_postgres_3';
  readonly hold: 'none' | 'yours' | 'taken';
  readonly waiting:
    | 'none'
    | 'hosts-pull'
    | 'harness-unavailable'
    | 'no-default-image'
    | 'no-pool-has-room'
    | 'no-pool-keeps-its-working-copies'
    | 'no-pool-matches'
    | 'platform-pool-disabled';
  readonly sandboxesOffered: boolean;
};

const meta = {
  title: 'Team/Runs/Run',
  ...pageStory<RunArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ run }) => `/w/acme/team/team_platform/runs/${run}`,
    args: {
      run: 'run_retries_2',
      hold: 'none',
      waiting: 'none',
      sandboxesOffered: false,
    },
    argTypes: {
      run: choice('Run', {
        run_retries_1: 'At a station the task has left',
        run_retries_2: 'Finished',
        run_retries_3: 'Working',
        run_billing_1: 'Run failed',
        run_postgres_3: 'Waiting for you',
      }),
      hold: choice('Hold of the working task', {
        none: 'Not on hold',
        yours: 'On hold by you',
        taken: 'On hold by someone else',
      }),
      waiting: choice('Why the working run waits', {
        none: 'It does not wait',
        'hosts-pull': 'For the hosts of a pull pool',
        'harness-unavailable': 'For a host that has its agent',
        'no-default-image': 'For a host with a default image',
        'no-pool-has-room': 'For a full pool',
        'no-pool-keeps-its-working-copies': 'For a pool that keeps its store',
        'no-pool-matches': 'For a pool that fits',
        'platform-pool-disabled': 'For the platform pool, which is off',
      }),
      sandboxesOffered: toggle('A settings page turns the platform pool on'),
    },
    world: ({ hold, waiting, sandboxesOffered }) => {
      if (sandboxesOffered) offerSandboxes();
      if (waiting !== 'none') {
        world().runs.task_retries = waitingFor(
          entryOf(world().runs, 'task_retries') ?? [],
          waiting,
          hoursAgo(0.1),
        );
      }
      if (hold === 'yours') {
        onHoldBy('team_platform', 'task_retries', SAM);
      }
      if (hold === 'taken') {
        onHoldBy('team_platform', 'task_retries', MAYA);
      }
    },
  }),
} satisfies Meta<PageArgs & RunArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const atStation =
  (station: string, shown: RegExp): Story['play'] =>
  async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: station }),
    ).toBeVisible();
    await expect(
      await canvas.findByRole('button', { name: shown }),
    ).toBeVisible();
  };

const waitsBecause =
  (reason: RegExp): Story['play'] =>
  async ({ canvas }) => {
    await expect(await canvas.findByText(reason)).toBeVisible();
  };

export const Run: Story = {
  play: atStation('Spec', /^Worked for 18m/),
};

export const AtAStationTheTaskHasLeft: Story = {
  args: { run: 'run_retries_1' },
  play: atStation('Triage', /^Worked for 6m/),
};

export const Working: Story = {
  args: { run: 'run_retries_3' },
  play: atStation('Implementation', /^Working/),
};

export const RunFailed: Story = {
  args: { run: 'run_billing_1' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^The run exited before it finished/),
    ).toBeVisible();
  },
};

export const WaitingForYou: Story = {
  args: { run: 'run_postgres_3' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', {
        name: 'Pull request 431 in acme/api, open, checks failing',
      }),
    ).toBeVisible();
  },
};

export const ShowingMemories: Story = {
  name: 'Showing the run’s memories',
  args: { run: 'run_postgres_3' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Memories' }),
    );
    const supplied = await canvas.findByRole('heading', {
      name: 'Supplied to the agent',
    });
    await waitFor(() => expect(supplied).toBeVisible());
  },
};

export const HeldByYou: Story = {
  args: { run: 'run_retries_3', hold: 'yours' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Resume' }),
    ).toBeVisible();
  },
};

export const Resuming: Story = {
  args: { run: 'run_retries_3', hold: 'yours' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Resume' }),
    );
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(
      within(dialog).getByRole('heading', { name: 'Resume the line' }),
    ).toBeVisible();
  },
};

export const Held: Story = {
  args: { run: 'run_retries_3', hold: 'taken' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Resume' }),
    ).toBeVisible();
  },
};

export const Waiting: Story = {
  name: 'Waiting for a pool',
  args: { run: 'run_retries_3', waiting: 'no-pool-has-room' },
  play: waitsBecause(/The pools that can take this run are full/),
};

export const WaitingForTheHostsOfAPullPool: Story = {
  args: { run: 'run_retries_3', waiting: 'hosts-pull' },
  play: waitsBecause(/The hosts of a pull pool or a trust can take this run/),
};

export const WaitingForAHostWithADefaultImage: Story = {
  args: { run: 'run_retries_3', waiting: 'no-default-image' },
  play: waitsBecause(/no online host has one ready/),
};

export const WaitingForAHostThatHasItsAgent: Story = {
  args: { run: 'run_retries_3', waiting: 'harness-unavailable' },
  play: waitsBecause(
    /No online host has Codex in the image that this run uses/,
  ),
};

export const WaitingForAPoolThatKeepsItsStore: Story = {
  args: { run: 'run_retries_3', waiting: 'no-pool-keeps-its-working-copies' },
  play: waitsBecause(/No pool or trust keeps its working copies/),
};

export const WaitingForAPoolThatFits: Story = {
  args: { run: 'run_retries_3', waiting: 'no-pool-matches' },
  play: waitsBecause(/No pool can take this run/),
};

export const WaitingForThePlatformPoolToBeOn: Story = {
  args: { run: 'run_retries_3', waiting: 'platform-pool-disabled' },
  play: waitsBecause(
    /Only the platform pool can take this run, and it is off for this workspace/,
  ),
};

const FOR_SANDBOXES = {
  run: 'run_retries_3',
  waiting: 'platform-pool-disabled',
  sandboxesOffered: true,
} as const;

export const WaitingForSandboxes: Story = {
  args: FOR_SANDBOXES,
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', { name: 'Turn on Cloud sandboxes' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'add a host' }),
    ).toBeVisible();
  },
};

export const WaitingForSandboxesAsAMember: Story = {
  args: { ...FOR_SANDBOXES, account: 'member' },
  play: waitsBecause(
    /Ask an owner or admin to turn on Cloud sandboxes to start this run/,
  ),
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the run' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The run could not be loaded.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
