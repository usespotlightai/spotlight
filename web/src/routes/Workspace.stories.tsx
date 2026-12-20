import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { THEME_STORAGE_KEY } from '@/hooks/useTheme';
import { APP_TABS_KEY } from '@/lib/app-tabs';
import { askForStar } from '@/lib/github-star-prompt';
import { inboxPath } from '@/lib/inbox';
import { runnersPath } from '@/lib/runner';
import { unreachableRetryDelay } from '@/lib/server-outage';
import { teamSectionPath } from '@/lib/team';
import { GROWTH_ID, PLATFORM_ID, SLUG, WORKSPACE } from '@/mocks/world';
import { settingsWorld } from '@/mocks/world/settings';
import {
  choice,
  type PageArgs,
  pageStory,
  toggle,
} from '@/stories/application';

const AFTER_ONE_RETRY = { timeout: unreachableRetryDelay(0) + 1_000 };

type ShellArgs = {
  readonly showing: 'inbox' | 'not-found' | 'settings' | 'setting-up';
  readonly tabs: boolean;
  readonly split: boolean;
};

const OPEN_TABS = {
  tabs: [
    { id: 'tab_inbox', path: inboxPath(SLUG), title: 'Inbox' },
    {
      id: 'tab_runs',
      path: teamSectionPath(SLUG, PLATFORM_ID, 'runs'),
      title: 'Runs',
    },
    {
      id: 'tab_agent',
      path: teamSectionPath(SLUG, GROWTH_ID, 'agent'),
      title: 'Agent',
    },
  ],
  activeId: 'tab_inbox',
};

const openTabs = (split: boolean) => {
  try {
    localStorage.setItem(
      `${APP_TABS_KEY}.${SLUG}`,
      JSON.stringify(
        split
          ? { ...OPEN_TABS, split: { id: 'tab_runs', side: 'right' } }
          : OPEN_TABS,
      ),
    );
  } catch {}
};

const meta = {
  title: 'Workspace/Shell',
  ...pageStory<ShellArgs>({
    at: ({ showing }) => {
      if (showing === 'not-found') return inboxPath('nowhere');
      if (showing === 'settings') return runnersPath(SLUG);

      return inboxPath(SLUG);
    },
    scope: ({ showing }) => (showing === 'settings' ? 'page' : 'app'),
    world: ({ showing, tabs, split }) => {
      if (tabs || split) {
        openTabs(split);
      }
      if (showing === 'setting-up') {
        settingsWorld().settingUp.push(WORKSPACE.id);
      }
    },
    args: { showing: 'inbox', tabs: false, split: false },
    argTypes: {
      showing: choice('Showing', {
        inbox: 'Inbox',
        'not-found': 'Workspace not found',
        settings: 'Settings',
        'setting-up': 'Setting up',
      }),
      tabs: toggle('Open tabs'),
      split: toggle('Split view'),
    },
  }),
} satisfies Meta<PageArgs & ShellArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const WORKSPACE_MENU = new RegExp(WORKSPACE.name);

export const Shell: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Inbox' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('complementary', { name: 'Sidebar' }),
    ).toBeVisible();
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
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.queryByRole('complementary', { name: 'Sidebar' }),
    ).toBeNull();
    await expect(canvasElement).toHaveTextContent(/^$/);
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'The workspace could not be loaded.',
        undefined,
        AFTER_ONE_RETRY,
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};

export const SignedOut: Story = {
  args: { account: 'signed-out' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Log in' }),
    ).toBeVisible();
  },
};

export const WorkspaceNotFound: Story = {
  args: { showing: 'not-found' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Workspace not found' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Create a workspace' }),
    ).toBeVisible();
  },
};

export const Settings: Story = {
  args: { showing: 'settings' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Runners' }),
    ).toBeVisible();
    await expect(
      await canvas.findByRole('link', { name: 'Back to app' }),
    ).toBeVisible();
  },
};

export const SettingUp: Story = {
  args: { showing: 'setting-up' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Setting up your workspace…',
      }),
    ).toBeVisible();
  },
};

export const OpenTabs: Story = {
  args: { tabs: true },
  play: async ({ canvas }) => {
    const tabs = within(
      await canvas.findByRole('navigation', { name: 'Tabs' }),
    );
    await expect(
      tabs.getByRole('button', { name: 'Inbox', current: 'page' }),
    ).toBeVisible();
    await expect(tabs.getByRole('button', { name: 'Runs' })).toBeVisible();
    await expect(tabs.getByRole('button', { name: 'Agent' })).toBeVisible();
  },
};

export const SplitView: Story = {
  args: { split: true },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Runs' }),
    ).toBeVisible();
    await expect(canvas.getByRole('heading', { name: 'Inbox' })).toBeVisible();
  },
};

export const StarPrompt: Story = {
  play: async ({ canvas }) => {
    await canvas.findByRole('button', { name: WORKSPACE_MENU });
    askForStar();
    const prompt = await screen.findByText('Enjoying Spotlight?');
    await waitFor(() => expect(prompt).toBeVisible());
  },
};

const openThemeMenu = (theme: 'light' | 'dark'): Story => ({
  beforeEach: () => {
    localStorage.setItem(THEME_STORAGE_KEY, theme);

    return () => localStorage.removeItem(THEME_STORAGE_KEY);
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: WORKSPACE_MENU }),
    );
    const chosen = await screen.findByRole('menuitemradio', {
      name: theme === 'light' ? 'Light' : 'Dark',
    });
    await waitFor(() => expect(chosen).toBeVisible());
    await expect(chosen).toBeChecked();
  },
});

export const ThemeMenuLight = openThemeMenu('light');

export const ThemeMenuDark = openThemeMenu('dark');
