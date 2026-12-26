import type { Meta, StoryObj } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import { expect, screen, waitFor, within } from 'storybook/test';

import { promptDraftKey } from '@/lib/agent-settings';
import { setScenario } from '@/mocks/scenario';
import { AGENT_SETTINGS } from '@/mocks/world/agent-settings';
import { AGENT_PAGES } from '@/mocks/world/team-agents';
import { AgentStage } from '@/stories/AgentStage';

const meta = {
  title: 'Team/Agents/Agent settings',
  component: AgentStage,
  args: {
    at: 'juno/settings',
    pages: AGENT_PAGES,
    state: 'data',
    growth: [],
    admin: true,
  },
  argTypes: {
    pages: { table: { disable: true } },
    growth: { table: { disable: true } },
    settings: { table: { disable: true } },
    tools: { table: { disable: true } },
    lines: { table: { disable: true } },
  },
  beforeEach: () => {
    onlineManager.setOnline(true);
    setScenario({});
    localStorage.removeItem(promptDraftKey('juno'));
  },
  render: (args) => <AgentStage key={`${args.at} ${args.admin}`} {...args} />,
} satisfies Meta<typeof AgentStage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Admin: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { level: 1, name: 'Settings' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Settings' }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(canvas.getByRole('switch', { name: 'Linear' })).toBeChecked();
    await expect(
      canvas.getByRole('switch', { name: 'Incidents' }),
    ).not.toBeChecked();
  },
};

export const Member: Story = {
  args: { admin: false },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'Only a workspace admin can change its tools, lines and ceiling.',
      ),
    ).toBeVisible();
    await expect(canvas.getByLabelText('Name')).toBeEnabled();
    await expect(canvas.queryByRole('switch', { name: 'Linear' })).toBeNull();
    await expect(canvas.getByText('Linear')).toBeVisible();
    await expect(canvas.queryByText('Slack')).toBeNull();
    await expect(canvas.getByRole('switch', { name: 'Pause' })).toBeEnabled();
    await expect(canvas.queryByText('Delete agent')).toBeNull();
  },
};

export const FromTerraform: Story = {
  args: { settings: { ...AGENT_SETTINGS, fromTerraform: true } },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Terraform manages these settings.'),
    ).toBeVisible();
    await expect(canvas.queryByRole('textbox', { name: 'Name' })).toBeNull();
    await expect(canvas.queryByRole('textbox', { name: 'Prompt' })).toBeNull();
    await expect(canvas.getAllByRole('switch')).toHaveLength(1);
  },
};

export const NothingConnected: Story = {
  args: { tools: [], lines: [] },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('This team has no integrations.'),
    ).toBeVisible();
    await expect(canvas.getByText('This team has no lines.')).toBeVisible();
  },
};

export const Renaming: Story = {
  play: async ({ canvas, userEvent }) => {
    const name = await canvas.findByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Ada{Enter}');
    await expect(
      await canvas.findByRole('link', {
        name: 'Ada Reading last night’s failed builds Platform',
      }),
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
        'Agent milo already exists. Please choose another name.',
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', {
        name: 'Juno Reading last night’s failed builds Platform',
      }),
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
      await canvas.findByRole('button', { name: 'Change the avatar of Juno' }),
    );
    const star = await screen.findByRole('radio', { name: 'Star' });
    await userEvent.click(star);
    await expect(star).toBeChecked();
  },
};

export const ChangingThePrompt: Story = {
  play: async ({ canvas, userEvent }) => {
    const prompt = await canvas.findByRole('textbox', { name: 'Prompt' });
    await userEvent.type(prompt, ' Write short messages.');
    // What is not saved yet is still there after a look at the chat.
    await userEvent.click(canvas.getByRole('link', { name: 'Team chat' }));
    await userEvent.click(canvas.getByRole('link', { name: 'Settings' }));
    await expect(
      await canvas.findByDisplayValue(/Write short messages\.$/),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Save prompt' }));
    await expect(
      canvas.queryByRole('button', { name: 'Save prompt' }),
    ).toBeNull();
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
      await canvas.findByText('Please enter a whole number of dollars.'),
    ).toBeVisible();
    await userEvent.clear(ceiling);
    await userEvent.type(ceiling, '80{Enter}');
    await expect(ceiling).toHaveValue('80');
    await expect(canvas.queryByRole('alert')).toBeNull();
  },
};

export const Pausing: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('switch', { name: 'Pause' }));
    await expect(
      await canvas.findByRole('link', { name: 'Juno Paused Platform' }),
    ).toBeVisible();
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
    await expect(
      canvas.getByRole('button', { name: 'Create agent' }),
    ).toBeVisible();
  },
};
