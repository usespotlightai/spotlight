import type { Meta, StoryContext, StoryObj } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import { expect, screen, waitFor, within } from 'storybook/test';

import { setScenario } from '@/mocks/scenario';
import { AGENT_PAGES, GROWTH_AGENTS } from '@/mocks/world/team-agents';
import { AgentStage } from '@/stories/AgentStage';

const meta = {
  title: 'Team/Agents/Agents page',
  component: AgentStage,
  args: { at: null, pages: AGENT_PAGES, state: 'data', growth: GROWTH_AGENTS },
  beforeEach: () => {
    onlineManager.setOnline(true);
    setScenario({});
  },
} satisfies Meta<typeof AgentStage>;

export default meta;

type Story = StoryObj<typeof meta>;

const openForm = async ({
  canvas,
  userEvent,
}: Pick<StoryContext, 'canvas' | 'userEvent'>) => {
  await userEvent.click(
    await canvas.findByRole('button', { name: 'Create agent' }),
  );

  return within(await screen.findByRole('dialog'));
};

export const AllAgents: Story = {
  play: async ({ canvas }) => {
    const list = within(await canvas.findByRole('list', { name: 'Agents' }));
    await expect(list.getAllByRole('listitem')).toHaveLength(7);
    await expect(list.getByRole('link', { name: 'Juno' })).toBeVisible();
  },
};

export const NoAgentsYet: Story = {
  args: { pages: [], growth: undefined },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No agents yet')).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Create agent' }),
    ).toBeVisible();
  },
};

export const NameTaken: Story = {
  play: async (context) => {
    const dialog = await openForm(context);
    await context.userEvent.type(
      dialog.getByRole('textbox', { name: 'Name' }),
      'juno',
    );
    await waitFor(() =>
      expect(
        dialog.getByText(
          'Agent juno already exists. Please choose another name.',
        ),
      ).toBeVisible(),
    );
    await expect(
      dialog.getByRole('button', { name: 'Create agent' }),
    ).toBeDisabled();
  },
};

export const CreatingAnAgent: Story = {
  args: { growth: [] },
  play: async (context) => {
    const { canvas, userEvent } = context;
    const dialog = await openForm(context);
    await userEvent.type(dialog.getByRole('textbox', { name: 'Name' }), 'Nova');
    await userEvent.type(
      dialog.getByRole('textbox', { name: /^What it does/ }),
      'Watches the sign-up flow',
    );
    await userEvent.click(dialog.getByRole('button', { name: /^Team:/ }));
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: 'Growth' }),
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Create agent' }));
    await expect(
      await canvas.findByRole('heading', { level: 1, name: 'Nova' }),
    ).toBeVisible();
  },
};
