import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { promptDraftKey } from '@/lib/agent-settings';
import { agentPages, withAgentPages } from '@/mocks/world/agent-pages';
import { agentStore } from '@/mocks/world/agents';
import {
  choice,
  pageStory,
  toggle,
  type PageArgs,
} from '@/stories/application';

const WHO = { juno: 'Agent with everything set', pip: 'Paused agent' };

type SettingsArgs = { agent: keyof typeof WHO; terraform: boolean };

const meta = {
  title: 'Team/Agents/Agent settings',
  ...pageStory<SettingsArgs>({
    at: ({ agent }) => `/w/acme/team/team_platform/agents/${agent}/settings`,
    args: { agent: 'juno', terraform: false },
    argTypes: {
      agent: choice('Agent', WHO),
      terraform: toggle('Managed by Terraform'),
    },
    world: ({ agent, account, terraform }) => {
      localStorage.removeItem(promptDraftKey(agent));
      withAgentPages();
      const { settings } = agentPages();
      settings[agent] = {
        ...settings[agent],
        managedBy: terraform ? 'terraform' : 'app',
        rights: {
          describes: !terraform,
          limits: !terraform && account === 'owner',
          pauses: true,
        },
      };
    },
  }),
} satisfies Meta<PageArgs & SettingsArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Admin: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { level: 1, name: 'Settings' }),
    ).toBeVisible();
    await expect(
      await canvas.findByRole('switch', { name: 'Linear' }),
    ).toBeChecked();
    await expect(await canvas.findByText(/\$18\.40/)).toBeVisible();
  },
};

export const Member: Story = {
  args: { account: 'member' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'Only workspace admins can change its tools, lines and ceiling.',
      ),
    ).toBeVisible();
    await expect(canvas.getByLabelText('Name')).toBeEnabled();
    await expect(canvas.queryByRole('switch', { name: 'Linear' })).toBeNull();
    await expect(canvas.getByRole('switch', { name: 'Pause' })).toBeEnabled();
    await expect(canvas.queryByText('Delete agent')).toBeNull();
  },
};

export const FromTerraform: Story = {
  args: { terraform: true },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Terraform manages these settings.'),
    ).toBeVisible();
    await expect(canvas.queryByRole('textbox', { name: 'Name' })).toBeNull();
    await expect(canvas.queryByRole('textbox', { name: 'Prompt' })).toBeNull();
    await expect(canvas.getAllByRole('switch')).toHaveLength(1);
  },
};

const RESTS =
  /^Its routines and follow-ups rest until \S+ 1\. What’s left is for questions from tasks\.$/;

export const NearItsCeiling: Story = {
  beforeEach: () => {
    agentPages().spent = { juno: 41.2 };
  },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText(RESTS)).toBeVisible();
    await expect(canvas.getByText('$41.20 spent this month')).toBeVisible();

    const ceiling = canvas.getByLabelText('Monthly ceiling');
    await userEvent.clear(ceiling);
    await userEvent.type(ceiling, '80{Enter}');
    await waitFor(() => expect(canvas.queryByText(RESTS)).toBeNull());
  },
};

export const AtItsCeiling: Story = {
  beforeEach: () => {
    agentPages().spent = { juno: 50 };
    agentStore().agents = agentStore().agents.map((each) =>
      each.id === 'juno' ? { ...each, standing: 'at-ceiling' } : each,
    );
    agentPages().presence = {};
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', { name: /^Juno At its ceiling/ }),
    ).toBeVisible();
    await expect(await canvas.findByText(/^\$50/)).toBeVisible();
    await expect(canvas.queryByText(RESTS)).toBeNull();
  },
};

export const Renaming: Story = {
  play: async ({ canvas, userEvent }) => {
    const name = await canvas.findByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Ada{Enter}');
    await expect(
      await canvas.findByRole('link', { name: /^Ada .*Platform/ }),
    ).toBeVisible();
  },
};

export const NameTaken: Story = {
  play: async ({ canvas, userEvent }) => {
    const name = await canvas.findByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'milo');
    await userEvent.tab();
    await expect(
      await canvas.findByText(
        'Agent milo already exists. Choose another name.',
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: /^Juno .*Platform/ }),
    ).toBeVisible();
  },
};

export const UndoingWithEscape: Story = {
  play: async ({ canvas, userEvent }) => {
    const name = await canvas.findByLabelText('Name');
    await userEvent.type(name, 'x{Escape}');
    await expect(name).toHaveValue('Juno');
    await userEvent.clear(name);
    await userEvent.tab();
    await expect(name).toHaveValue('Juno');
  },
};

export const ChoosingAnAvatar: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Change avatar for Juno' }),
    );
    const star = await screen.findByRole('radio', { name: 'Star' });
    await userEvent.click(star);
    await waitFor(() => expect(star).toBeChecked());
  },
};

export const ChangingThePrompt: Story = {
  play: async ({ canvas, userEvent }) => {
    const prompt = await canvas.findByRole('textbox', { name: 'Prompt' });
    await userEvent.type(prompt, ' Write short messages.');
    // What is not saved yet is still there after a look at the chat.
    await userEvent.click(canvas.getByRole('link', { name: 'Team chat' }));
    const about = canvas.getByRole('complementary', { name: 'About Juno' });
    await userEvent.click(
      within(about).getByRole('link', { name: 'Settings' }),
    );
    await expect(
      await canvas.findByDisplayValue(/Write short messages\.$/),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Save prompt' }));
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: 'Save prompt' })).toBeNull(),
    );
    await expect(
      canvas.getByDisplayValue(/Write short messages\.$/),
    ).toBeVisible();
  },
};

export const WrongCeiling: Story = {
  play: async ({ canvas, userEvent }) => {
    const ceiling = await canvas.findByLabelText('Monthly ceiling');
    await userEvent.clear(ceiling);
    await userEvent.type(ceiling, '0');
    await expect(
      await canvas.findByText('Enter a whole number of dollars.'),
    ).toBeVisible();
    await userEvent.clear(ceiling);
    await userEvent.type(ceiling, '80{Enter}');
    await expect(ceiling).toHaveValue('80');
    await expect(canvas.queryByRole('alert')).toBeNull();
  },
};

export const Pausing: Story = {
  play: async ({ canvas, userEvent }) => {
    const pause = await canvas.findByRole('switch', { name: 'Pause' });
    await userEvent.click(pause);
    await waitFor(() => expect(pause).toBeChecked());
  },
};

export const SavingFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    const pause = await canvas.findByRole('switch', { name: 'Pause' });
    await userEvent.click(pause);
    await waitFor(() => expect(pause).not.toBeChecked());
  },
};

export const Deleting: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Delete Juno' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete agent' }),
    );
    await waitFor(() =>
      expect(canvas.queryByRole('link', { name: /^Juno/ })).toBeNull(),
    );
  },
};

export const DeletingFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Delete Juno' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete agent' }),
    );
    await expect(
      await canvas.findByText(/^Sorry, that could not be/),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect((await canvas.findAllByRole('status'))[0]).toBeVisible();
  },
};
