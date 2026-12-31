import type { Meta, StoryContext, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { agentsPath } from '@/lib/team-agent';
import { SLUG } from '@/mocks/world';
import { withQueuedAgent } from '@/mocks/world/agent-pages';
import { teamAgent, withAgents } from '@/mocks/world/agents';
import { type PageArgs, pageStory } from '@/stories/application';

const page = pageStory({ at: agentsPath(SLUG), world: () => withAgents() });

const meta = {
  title: 'Team/Agents/Agents page',
  ...page,
} satisfies Meta<PageArgs>;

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
    const list = within(
      await within(await canvas.findByRole('main')).findByRole('list', {
        name: 'Agents',
      }),
    );
    await expect(list.getAllByRole('listitem')).toHaveLength(6);
    await expect(list.getByRole('link', { name: 'Juno' })).toBeVisible();
    await expect(list.getAllByText('At its ceiling')[0]).toBeInTheDocument();
    await expect(
      canvas.getByRole('link', { name: 'All agents' }),
    ).toHaveAttribute('aria-current', 'page');
  },
};

export const WithAQueuedAgent: Story = {
  beforeEach: () => withQueuedAgent(),
  play: async ({ canvas }) => {
    const juno = await within(await canvas.findByRole('main')).findByRole(
      'link',
      { name: 'Juno' },
    );
    const row = juno.closest('li');
    await expect(row).toHaveTextContent('Queued');
    await expect(row).not.toHaveTextContent('Thinking');
    await expect(
      canvas.getByRole('link', { name: /^Juno Queued/ }),
    ).toBeVisible();
  },
};

export const NoAgentsYet: Story = {
  ...pageStory({ at: agentsPath(SLUG), world: () => withAgents([]) }),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No agents yet')).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Create agent' }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading agents' }),
    ).toBeVisible();
  },
};

export const CouldNotLoad: Story = {
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: 'Try again' }),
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
        dialog.getByText('Agent juno already exists. Choose another name.'),
      ).toBeVisible(),
    );
    await expect(
      dialog.getByRole('button', { name: 'Create agent' }),
    ).toBeDisabled();
  },
};

export const NameNobodyCanTag: Story = {
  play: async (context) => {
    const dialog = await openForm(context);
    await context.userEvent.type(
      dialog.getByRole('textbox', { name: 'Name' }),
      'everyone',
    );
    await waitFor(() =>
      expect(
        dialog.getByText(
          'An agent can’t be called everyone. Choose another name.',
        ),
      ).toBeVisible(),
    );
  },
};

export const TeamIsFull: Story = {
  ...pageStory({
    at: agentsPath(SLUG),
    world: () =>
      withAgents(
        [
          'Ada',
          'Bo',
          'Cleo',
          'Dex',
          'Eli',
          'Fay',
          'Gus',
          'Hal',
          'Ivy',
          'Jo',
        ].map((name) => teamAgent(name)),
      ),
  }),
  play: async (context) => {
    const dialog = await openForm(context);
    await waitFor(() =>
      expect(
        dialog.getByText('A team can have 10 agents. Delete one first.'),
      ).toBeVisible(),
    );
    await expect(
      dialog.getByRole('button', { name: 'Create agent' }),
    ).toBeDisabled();
  },
};

export const CouldNotCreate: Story = {
  args: { actions: 'fail' },
  play: async (context) => {
    const dialog = await openForm(context);
    await context.userEvent.type(
      dialog.getByRole('textbox', { name: 'Name' }),
      'Wren{Enter}',
    );
    const failure = await dialog.findByText(
      'Sorry, that could not be saved. Please try again.',
    );
    await waitFor(() => expect(failure).toBeVisible());
  },
};

export const CreatingAnAgent: Story = {
  play: async (context) => {
    const { canvas, userEvent } = context;
    const dialog = await openForm(context);
    await userEvent.type(dialog.getByRole('textbox', { name: 'Name' }), 'Wren');
    await userEvent.type(
      dialog.getByRole('textbox', { name: /^What it does/ }),
      'Answers support questions',
    );
    await userEvent.click(dialog.getByRole('button', { name: /^Team:/ }));
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: 'Growth' }),
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Create agent' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The sixth shows in the sidebar while its page is open.
    await expect(
      await canvas.findByRole('link', { name: /^Wren/ }),
    ).toHaveAttribute('aria-current', 'page');
  },
};
