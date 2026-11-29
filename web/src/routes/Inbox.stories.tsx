import type { Meta, StoryObj } from '@storybook/react-vite';

import { stateFor } from '@/lib/github';
import { inboxItemPath, inboxPath } from '@/lib/inbox';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import {
  ALERT_REQUEST_ID,
  COST_ALERT_REQUEST_ID,
  DECIDED_MEMORIES_REQUEST_ID,
  MEMORIES_REQUEST_ID,
  SETUP_ITEM_ID,
  TASK_PROPOSALS_REQUEST_ID,
} from '@/mocks/world/inbox';
import { inboxStore } from '@/mocks/world/inbox-store';
import { settingsWorld } from '@/mocks/world/settings';
import { NO_FLEET } from '@/mocks/world/settings-runners';
import { teamChats } from '@/mocks/world/team-chats';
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

type Configuration = 'not-started' | 'working' | 'done';

type Standing = 'seeded' | 'assignee' | 'team' | 'following';

type InboxArgs = {
  readonly opened: string;
  readonly groupedTask: boolean;
  readonly gitHubInstalled: boolean;
  readonly hostConnected: boolean;
  readonly configuration: Configuration;
  readonly admin: boolean;
  readonly editingMemory: boolean;
  readonly approvingMemory: boolean;
  readonly restoringMemory: boolean;
  readonly answeringYes: boolean;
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
      configuration: 'done',
      admin: true,
      editingMemory: false,
      approvingMemory: false,
      restoringMemory: false,
      answeringYes: false,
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
      configuration: {
        ...choice<Configuration>('Configuration as code', {
          'not-started': 'Not started',
          working: 'Setup chat working',
          done: 'Pull request opened',
        }),
        if: SETTING_UP,
      },
      admin: { ...toggle('Workspace owner or admin'), if: SETTING_UP },
      editingMemory: toggle('Edit the first memory'),
      approvingMemory: toggle('Approve the open memory'),
      restoringMemory: toggle('Restore the rejected memory'),
      answeringYes: toggle('Answer Yes'),
      standing: choice<Standing>('Viewer stands as', {
        seeded: 'As seeded',
        assignee: 'Assignee',
        team: 'Team, nobody assigned',
        following: 'Follower',
      }),
    },
    world: ({
      opened,
      groupedTask,
      gitHubInstalled,
      hostConnected,
      configuration,
      admin,
      standing,
    }) => {
      if (groupedTask) {
        onOneTask();
      }

      if (standing !== 'seeded') {
        for (const entry of inboxStore().entries) {
          if (entry.kind === 'task' && entry.id === opened) {
            entry.standing = standing;
          }
        }
      }

      if (opened !== SETUP_ITEM_ID) return;

      const settings = settingsWorld();
      settings.gitHubConnected = gitHubInstalled;
      settings.viewerIsAdmin = admin;
      if (!hostConnected) settings.fleet = structuredClone(NO_FLEET);

      const chats = teamChats()[PLATFORM_ID] ?? [];
      if (configuration === 'not-started') {
        teamChats()[PLATFORM_ID] = chats.filter(({ chat }) => !chat.setup);
      }
      if (configuration === 'working') {
        for (const { chat } of chats) {
          if (chat.setup) chat.setup.pullRequest = null;
        }
      }
    },
    script: ({
      opened,
      editingMemory,
      approvingMemory,
      restoringMemory,
      answeringYes,
    }) => {
      if (opened === MEMORIES_REQUEST_ID && editingMemory) {
        return async (screen, user) => {
          await user.click(
            (await screen.findAllByRole('button', { name: /^Edit/ }))[0],
          );
        };
      }
      if (opened === DECIDED_MEMORIES_REQUEST_ID && restoringMemory) {
        return async (screen, user) => {
          await user.click(
            await screen.findByRole('button', { name: /^Restore memory / }),
          );
        };
      }
      if (opened === MEMORIES_REQUEST_ID && approvingMemory) {
        return async (screen, user) => {
          const approvable = await screen.findAllByRole('button', {
            name: /^Approve memory /,
          });
          await user.click(
            approvable.find(
              (button) =>
                !(button instanceof HTMLButtonElement && button.disabled),
            ) ?? approvable[0],
          );
        };
      }
      if (answeringYes) {
        return async (screen, user) => {
          await user.click(await screen.findByRole('button', { name: 'Yes' }));
        };
      }

      return undefined;
    },
  }),
} satisfies Meta<PageArgs & InboxArgs>;

export default meta;

export const Items: StoryObj<typeof meta> = {};

export const ProposedTasks: StoryObj<typeof meta> = {
  args: { opened: TASK_PROPOSALS_REQUEST_ID },
};

export const ProposedTasksOnTheTask: StoryObj<typeof meta> = {
  args: { opened: 'task_retry_after:0' },
};
