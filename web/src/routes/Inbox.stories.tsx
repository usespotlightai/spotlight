import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';

import { stateFor } from '@/lib/github';
import { inboxItemPath, inboxPath } from '@/lib/inbox';
import { api, notFound } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { teamAgent, withAgents } from '@/mocks/world/agents';
import {
  ALERT_REQUEST_ID,
  COST_ALERT_REQUEST_ID,
  DECIDED_MEMORIES_REQUEST_ID,
  MEMORIES_REQUEST_ID,
  SETUP_ITEM_ID,
  TASK_PROPOSALS_REQUEST_ID,
} from '@/mocks/world/inbox';
import { LEARNING_RUN_ID } from '@/mocks/world/inbox-memories';
import { inboxStore } from '@/mocks/world/inbox-store';
import { offerSandboxes, settingsWorld } from '@/mocks/world/settings';
import { NO_FLEET } from '@/mocks/world/settings-runners';
import {
  choice,
  type PageArgs,
  pageStory,
  toggle,
} from '@/stories/application';

const GITHUB_INSTALLED = 'github-installed';

const GROUPED = [MEMORIES_REQUEST_ID, COST_ALERT_REQUEST_ID, ALERT_REQUEST_ID];

// The inbox shows one item per task: put proposed memories, two station
// alerts and an open station question on the task of the memories.
const onOneTask = () => {
  const { entries } = inboxStore();
  const first = entries.find((each) => each.id === MEMORIES_REQUEST_ID);

  if (first?.kind !== 'task') return;

  for (const entry of entries) {
    if (entry.kind !== 'task') continue;
    if (GROUPED.includes(entry.id)) {
      Object.assign(entry, {
        taskId: first.taskId,
        title: first.title,
        unread: true,
        resolved: false,
      });
    }
    if (entry.inboxRequest === null && entry.taskId === first.taskId) {
      Object.assign(entry, { unread: true, resolved: false });
    }
  }
};

const GITHUB_INSTALLED_PATH = `/github/installed?installation_id=58213907&state=${encodeURIComponent(
  stateFor({
    slug: SLUG,
    teamId: PLATFORM_ID,
    from: inboxItemPath(SLUG, SETUP_ITEM_ID),
  }),
)}`;

const SETTING_UP = { arg: 'opened', eq: SETUP_ITEM_ID };

type Standing = 'seeded' | 'assignee' | 'team' | 'following' | 'cannot act';

type Sandboxes = 'not-offered' | 'off' | 'on';

type InboxArgs = {
  readonly opened: string;
  readonly groupedTask: boolean;
  readonly gitHubInstalled: boolean;
  readonly hostConnected: boolean;
  readonly terraformApplied: boolean;
  readonly sandboxes: Sandboxes;
  readonly standing: Standing;
};

const meta = {
  title: 'Inbox/Items',
  ...pageStory<InboxArgs>({
    at: ({ opened }) => {
      if (opened === 'none') return inboxPath(SLUG);
      if (opened === GITHUB_INSTALLED) return GITHUB_INSTALLED_PATH;

      return inboxItemPath(SLUG, opened);
    },
    args: {
      opened: 'none',
      groupedTask: false,
      gitHubInstalled: true,
      hostConnected: true,
      terraformApplied: true,
      sandboxes: 'not-offered',
      standing: 'seeded',
    },
    argTypes: {
      opened: choice('Open item', {
        none: 'None',
        'task_rate_limits:0': 'Waiting for review',
        'task_retry_after:0': 'Suggests closing the task',
        'task_latency:0': 'Awaiting approval',
        'task_signup_survey:0': 'A comment to post',
        'task_checkout:0': 'A command to run',
        'task_pricing_toggle:0': 'Asked of someone else',
        'task_referral:0': 'Approved with changes',
        'task_disk:0': 'Dismissed',
        'task_billing:0': 'Repeated failure',
        'task_retries:0': 'Answered',
        [MEMORIES_REQUEST_ID]: 'Proposed memories',
        [DECIDED_MEMORIES_REQUEST_ID]: 'Memories decided',
        [TASK_PROPOSALS_REQUEST_ID]: 'Proposed tasks',
        [COST_ALERT_REQUEST_ID]: 'Station alert',
        [ALERT_REQUEST_ID]: 'Alert resolved',
        [SETUP_ITEM_ID]: 'Set up your team',
        [GITHUB_INSTALLED]: 'Setup with GitHub installed',
      }),
      groupedTask: toggle(
        'Proposed memories, two alerts and a station question on one task',
      ),
      gitHubInstalled: { ...toggle('GitHub App installed'), if: SETTING_UP },
      hostConnected: { ...toggle('Host connected'), if: SETTING_UP },
      terraformApplied: { ...toggle('Terraform applied'), if: SETTING_UP },
      sandboxes: {
        ...choice<Sandboxes>('Sandboxes on a settings page', {
          'not-offered': 'Not offered',
          off: 'Off',
          on: 'On',
        }),
        if: SETTING_UP,
      },
      standing: choice<Standing>('Viewer stands as', {
        seeded: 'As seeded',
        assignee: 'Assignee',
        team: 'Team, nobody assigned',
        following: 'Follower',
        'cannot act': 'Assignee who cannot act on the team',
      }),
    },
    world: ({
      opened,
      groupedTask,
      gitHubInstalled,
      hostConnected,
      terraformApplied,
      sandboxes,
      standing,
    }) => {
      if (groupedTask) {
        onOneTask();
      }

      if (standing !== 'seeded') {
        for (const entry of inboxStore().entries) {
          if (entry.kind === 'task' && entry.id === opened) {
            entry.standing = standing === 'cannot act' ? null : standing;
            entry.unread = entry.unread && standing !== 'cannot act';
          }
        }
      }

      if (opened !== SETUP_ITEM_ID) return;

      const settings = settingsWorld();
      settings.gitHubConnected = gitHubInstalled;
      settings.terraformApplied = terraformApplied;
      if (!hostConnected) settings.fleet = structuredClone(NO_FLEET);
      if (sandboxes !== 'not-offered') {
        offerSandboxes({ on: sandboxes === 'on' });
        // The steps of a resolved setup show dimmed.
        const setup = inboxStore().entries.find(({ id }) => id === opened);
        if (setup) Object.assign(setup, { resolved: false });
      }
    },
  }),
} satisfies Meta<PageArgs & InboxArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const opens = (opened: string, heading: string): Story => ({
  args: { opened },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: heading }),
    ).toBeVisible();
  },
});

export const Items: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Select an item to open it.'),
    ).toBeVisible();
    await expect(canvas.getByRole('button', { name: /^Open/ })).toBeVisible();
  },
};

export const WindowTitle: Story = {
  play: async ({ canvas }) => {
    await waitFor(() => expect(document.title).toBe('Inbox | Acme'));
    await expect(
      await canvas.findByText('Inbox | Acme', { selector: '[role="status"]' }),
    ).toBeInTheDocument();
  },
};

export const WindowTitleFollowsThePage: Story = {
  play: async ({ canvas, userEvent }) => {
    await waitFor(() => expect(document.title).toBe('Inbox | Acme'));
    const [runs] = await canvas.findAllByRole('link', { name: 'Runs' });
    await userEvent.click(runs);
    await waitFor(() => expect(document.title).toBe('Runs | Platform'));
    await expect(
      await canvas.findByText('Runs | Platform', {
        selector: '[role="status"]',
      }),
    ).toBeInTheDocument();
  },
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: /^Resolved\s*0$/ }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Resolved' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Resolve' })).toBeNull();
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

export const SignedOut: Story = {
  args: { account: 'signed-out' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Sign in' }),
    ).toBeVisible();
  },
};

export const NoWorkspaceYet: Story = {
  args: { account: 'no-workspace' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Create workspace' }),
    ).toBeVisible();
  },
};

export const WaitingForReview = opens(
  'task_rate_limits:0',
  'Add rate limiting to the public API',
);

export const SuggestsClosingTheTask = opens(
  'task_retry_after:0',
  'Close the task?',
);

export const AwaitingApproval = opens(
  'task_latency:0',
  'Silence the p99 alert for 45 minutes while the connection pool is resized?',
);

export const ACommentToPost = opens(
  'task_signup_survey:0',
  'Post the experiment design on GRO-131?',
);

export const ACommandToRun = opens('task_checkout:0', 'Connect GitHub?');

export const AskedOfSomeoneElse = opens(
  'task_pricing_toggle:0',
  'File a follow-up issue for the invoice emails?',
);

export const ApprovedWithChanges = opens(
  'task_referral:0',
  'Request approved with changes',
);

export const Dismissed = opens(
  'task_disk:0',
  'Worker disk filling up on eu-west-1',
);

export const RepeatedFailure: Story = {
  args: { opened: 'task_billing:0' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Reconcile open invoices after the retry drain',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};

export const Answered = opens('task_retries:0', 'Remember this?');

export const ProposedMemories = opens(MEMORIES_REQUEST_ID, 'Remember this?');

export const MemoryFromAnAnswer: Story = {
  args: { opened: MEMORIES_REQUEST_ID },
  beforeEach: () => {
    const store = inboxStore();

    store.entries = store.entries.map((each) =>
      each.kind === 'task' && each.id === MEMORIES_REQUEST_ID
        ? {
            ...each,
            inboxRequest: { form: 'memories', about: LEARNING_RUN_ID },
          }
        : each,
    );
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Remember this?' }),
    ).toBeVisible();
    await expect(canvas.getByText('Maya Chen wrote:')).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Remember memory 1' }),
    ).toBeEnabled();
  },
};

export const MemoriesDecided: Story = {
  args: { opened: DECIDED_MEMORIES_REQUEST_ID },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The task moved to Resolved. No reply needed.'),
    ).toBeVisible();
  },
};

export const MemoriesOfAnotherTeam: Story = {
  args: { opened: MEMORIES_REQUEST_ID },
  beforeEach: () => {
    for (const review of Object.values(inboxStore().memoryReviews)) {
      review.mayDecide = false;
    }
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', {
        name: 'Remember memory 3',
        description:
          /Only members of the team and workspace admins can decide on its memories\.$/,
      }),
    ).toBeDisabled();
  },
};

export const RememberingAMemory: Story = {
  args: { opened: MEMORIES_REQUEST_ID },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Remember memory 3' }),
    );
    await expect(await canvas.findByText(/all reviewed/)).toBeVisible();
  },
};

export const ProposedTasks = opens(
  TASK_PROPOSALS_REQUEST_ID,
  'Close the task?',
);

export const ProposedTasksOnTheTask = opens(
  'task_retry_after:0',
  'Send Retry-After with 503 responses',
);

export const StationAlert: Story = {
  args: { opened: COST_ALERT_REQUEST_ID },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Alert fired at Implementation',
      }),
    ).toBeVisible();
    await expect(canvas.getByText(/^Firing since/)).toBeVisible();
  },
};

export const AlertResolved: Story = {
  args: { opened: ALERT_REQUEST_ID },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Back under the alert since/),
    ).toBeVisible();
  },
};

export const AsAssignee: Story = {
  args: { opened: 'task_latency:0', standing: 'assignee' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Approve grafana.silence' }),
    ).toBeEnabled();
  },
};

export const AsTeamNobodyAssigned: Story = {
  args: { opened: 'task_latency:0', standing: 'team' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Approve grafana.silence' }),
    ).toBeEnabled();
  },
};

export const AsFollower: Story = {
  args: { opened: 'task_latency:0', standing: 'following' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'You’re following this task. Only the assignee can reply here.',
      ),
    ).toBeVisible();
  },
};

export const AsAssigneeWhoCannotAct: Story = {
  args: { opened: 'task_latency:0', standing: 'cannot act' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Only team members can reply here.'),
    ).toBeVisible();
  },
};

export const SettingUp: Story = {
  args: { opened: SETUP_ITEM_ID, terraformApplied: false },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Set up your team' }),
    ).toBeVisible();
    await expect(
      await canvas.findByRole('button', { name: /GitHub/, expanded: false }),
    ).toBeVisible();
  },
};

export const SetUpAsCode: Story = {
  args: { opened: SETUP_ITEM_ID, terraformApplied: true },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Set up your team' }),
    ).toBeVisible();
  },
};

export const SettingUpFromNothing: Story = {
  args: {
    opened: SETUP_ITEM_ID,
    gitHubInstalled: false,
    hostConnected: false,
    terraformApplied: false,
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Connect GitHub')).toBeVisible();
  },
};

const choosing = {
  opened: SETUP_ITEM_ID,
  hostConnected: false,
  terraformApplied: false,
  sandboxes: 'off',
} as const;

export const ChoosingWhereAgentsRun: Story = {
  args: choosing,
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', { name: 'Turn on Cloud sandboxes' }),
    ).toHaveAttribute(
      'href',
      `/w/acme/settings/custom/sandboxes?from=${encodeURIComponent(inboxItemPath(SLUG, SETUP_ITEM_ID))}`,
    );
    await expect(
      canvas.getByRole('link', { name: 'Add a host' }),
    ).toBeVisible();
  },
};

export const ChoosingWhereAgentsRunAsAMember: Story = {
  args: { ...choosing, account: 'member' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Ask an owner to set this up.'),
    ).toBeVisible();
    await expect(canvas.queryByRole('link', { name: /^Turn on/ })).toBeNull();
    await expect(canvas.queryByRole('link', { name: 'Add a host' })).toBeNull();
  },
};

export const SandboxesTurnedOn: Story = {
  args: { ...choosing, sandboxes: 'on' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /Choose where agents run/ }),
    );
    await waitFor(() => expect(canvas.getByText('On')).toBeVisible());
    await expect(
      canvas.getByRole('link', { name: 'Add a host' }),
    ).toBeVisible();
  },
};

const KEY_STEP = /Add a model key/;

const giveKey = async (
  {
    canvas,
    userEvent,
  }: Pick<Parameters<NonNullable<Story['play']>>[0], 'canvas' | 'userEvent'>,
  key: string,
): Promise<void> => {
  const field = await canvas.findByLabelText('API key');
  await expect(field).toHaveAttribute('type', 'password');
  await userEvent.type(field, key);
  await userEvent.click(canvas.getByRole('button', { name: 'Save key' }));
};

export const AddingAModelKey: Story = {
  args: { ...choosing, sandboxes: 'on' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByLabelText('API key')).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Save key' }),
    ).toBeDisabled();
  },
};

export const ModelKeyRefused: Story = {
  args: { ...choosing, sandboxes: 'on' },
  play: async ({ canvas, userEvent }) => {
    await giveKey({ canvas, userEvent }, 'sk-ant-api03-refused');
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      'Anthropic doesn’t accept this key.',
    );
    await expect(canvas.getByLabelText('API key')).toBeInvalid();
  },
};

export const ModelKeyAdded: Story = {
  args: { ...choosing, sandboxes: 'on' },
  play: async ({ canvas, userEvent }) => {
    await giveKey({ canvas, userEvent }, 'sk-ant-api03-not-a-real-key');
    await expect(
      await canvas.findByRole('button', { name: KEY_STEP, expanded: false }),
    ).toBeVisible();
    await expect(
      canvas.queryByDisplayValue('sk-ant-api03-not-a-real-key'),
    ).toBeNull();
  },
};

export const ModelKeyDoesNotFit: Story = {
  args: { ...choosing, sandboxes: 'on' },
  play: async ({ canvas, userEvent }) => {
    await giveKey({ canvas, userEvent }, 'sk-proj-not-a-real-key');
    await expect(
      await canvas.findByText(
        'Your OpenAI key is saved, but Claude Code, the default, needs a key from Anthropic.',
      ),
    ).toBeVisible();
    await expect(canvas.getByLabelText('API key')).toHaveValue('');
    await expect(canvas.queryByRole('button', { name: KEY_STEP })).toBeNull();
  },
};

export const ModelKeyAsAMember: Story = {
  args: { ...choosing, sandboxes: 'on', account: 'member' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Ask an owner or admin to add the key.'),
    ).toBeVisible();
    await expect(canvas.queryByLabelText('API key')).toBeNull();
  },
};

export const MeetingTheAgent: Story = {
  ...pageStory<InboxArgs>({
    at: inboxItemPath(SLUG, SETUP_ITEM_ID),
    args: { ...meta.args, opened: SETUP_ITEM_ID, terraformApplied: false },
    world: () => {
      withAgents([teamAgent('Juno')]);
      settingsWorld().terraformApplied = false;
      useHandlers(
        api.get('/teams/:teamId/chats/main/:agentId', () => notFound()),
      );
    },
  }),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Meet Juno')).toBeVisible();
    await expect(
      await canvas.findByRole('link', { name: 'Open chat' }),
    ).toBeVisible();
  },
};

export const GitHubJustInstalled: Story = {
  args: { opened: GITHUB_INSTALLED },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /GitHub/, expanded: false }),
    );
    const configure = canvas.getByRole('link', {
      name: 'Configure on GitHub',
    });
    await waitFor(() => expect(configure).toBeVisible());
  },
};

export const OnOneTask: Story = {
  args: { opened: MEMORIES_REQUEST_ID, groupedTask: true },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('article', {
        name: 'Alert fired at Implementation',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Remember this?' }),
    ).toBeVisible();
  },
};
