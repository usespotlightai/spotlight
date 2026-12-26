import type { Meta, StoryObj } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import { expect, screen, waitFor, within } from 'storybook/test';

import { setScenario } from '@/mocks/scenario';
import {
  AGENT_PAGES,
  FIRST_MESSAGE,
  GROWTH_AGENTS,
  JUNO_WITH_MILO,
} from '@/mocks/world/team-agents';
import { AgentStage } from '@/stories/AgentStage';

const meta = {
  title: 'Team/Agents/Agent page',
  component: AgentStage,
  args: {
    at: 'juno',
    pages: AGENT_PAGES,
    state: 'data',
    growth: [],
  },
  argTypes: {
    pages: { table: { disable: true } },
    growth: { table: { disable: true } },
  },
  beforeEach: () => {
    onlineManager.setOnline(true);
    setScenario({});
  },
  render: (args) => <AgentStage key={`${args.at} ${args.state}`} {...args} />,
} satisfies Meta<typeof AgentStage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Working: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Reading last night’s failed builds…'),
    ).toBeVisible();
    await expect(
      await canvas.findByRole('link', {
        name: 'Milo Waiting for you Platform',
      }),
    ).toBeVisible();
  },
};

export const WaitingForYou: Story = {
  args: { at: 'milo' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Should I replace it with our own/),
    ).toBeVisible();
  },
};

export const NothingSaidYet: Story = {
  args: { at: 'pip' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/^Say what you need/)).toBeVisible();
  },
};

export const SwitchingAgents: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('link', {
        name: 'Milo Waiting for you Platform',
      }),
    );
    await expect(
      await canvas.findByRole('heading', { level: 1, name: 'Milo' }),
    ).toBeVisible();
  },
};

export const OnlyOneTeam: Story = {
  args: { growth: undefined },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', {
        name: 'Juno Reading last night’s failed builds',
      }),
    ).toBeVisible();
  },
};

export const ManyAgents: Story = {
  args: { growth: GROWTH_AGENTS },
  play: async ({ canvas, userEvent }) => {
    const all = await canvas.findByRole('link', { name: 'All agents' });
    await expect(canvas.queryByRole('link', { name: /^Wren/ })).toBeNull();
    await userEvent.click(all);
    await expect(all).toHaveAttribute('aria-current', 'page');
    await expect(
      await canvas.findByRole('link', { name: 'Wren' }),
    ).toBeVisible();
  },
};

export const HiddenAgentNeedsYou: Story = {
  args: {
    growth: GROWTH_AGENTS.map((agent) =>
      agent.id === 'wren' ? { ...agent, mood: 'stuck' } : agent,
    ),
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', { name: 'Wren Stuck Growth' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('link', { name: /^Remy/ })).toBeNull();
  },
};

export const ArtifactOpen: Story = {
  args: { at: 'juno?artifact=artifact_flaky' },
  play: async ({ canvas, userEvent }) => {
    await expect(
      await canvas.findByText(
        'Four tests caused 31 of the 38 red builds this month.',
      ),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Version' }));
    const menu = await screen.findByRole('menu');
    await waitFor(() => expect(menu).toBeVisible());
    await userEvent.keyboard('{Escape}');
  },
};

export const OlderVersion: Story = {
  args: { at: 'juno?artifact=artifact_flaky' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Version' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: /^Version 2/ }),
    );
    await expect(
      await canvas.findByText(
        'Three tests caused 22 of the 27 red builds this month.',
      ),
    ).toBeVisible();
  },
};

export const ThreadOpen: Story = {
  args: { at: 'juno?thread=juno_4' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Reply in the thread' }),
      'Thank you both',
    );
    await userEvent.keyboard('{Enter}');
    await expect(await canvas.findByText('Thank you both')).toBeVisible();
  },
};

export const PrivateChat: Story = {
  args: { at: 'juno/chats/private_1' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Explain our build cache' }),
    ).toBeVisible();
    await expect(canvas.getByRole('img', { name: 'Private' })).toBeVisible();
  },
};

export const NewPrivateChat: Story = {
  args: { at: 'juno/chats/new' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Message Juno privately…' }),
      'Is my branch safe to merge?',
    );
    await userEvent.keyboard('{Enter}');
    await expect(
      await canvas.findByRole('heading', {
        level: 1,
        name: 'Is my branch safe to merge?',
      }),
    ).toBeVisible();
  },
};

export const SecondAgentTagged: Story = {
  args: { pages: [JUNO_WITH_MILO, ...AGENT_PAGES.slice(1)] },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/^Yes, from version 5/)).toBeVisible();
  },
};

export const Sending: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Message Juno…' }),
      'Thanks, Juno',
    );
    await userEvent.keyboard('{Enter}');
    await expect(await canvas.findByText('Thanks, Juno')).toBeVisible();
  },
};

export const GettingWork: Story = {
  args: { at: 'pip' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Message Pip…' }),
      'Please write the notes for 2.4',
    );
    await userEvent.keyboard('{Enter}');
    await expect(
      await canvas.findByRole('link', { name: 'Pip Thinking Platform' }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading the agent' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The agent could not be loaded.'),
    ).toBeVisible();
  },
};

export const ClosingWithEscape: Story = {
  play: async ({ canvas, userEvent }) => {
    const card = await canvas.findByRole('link', {
      name: /^Flaky tests this month.*Version/,
    });
    await userEvent.click(card);
    await canvas.findByRole('button', { name: 'Back to Juno' });
    await userEvent.keyboard('{Escape}');
    await expect(
      await canvas.findByRole('complementary', { name: 'About Juno' }),
    ).toBeVisible();
    await expect(card).toHaveFocus();
  },
};

export const ThreadAndBack: Story = {
  play: async ({ canvas, userEvent }) => {
    const details = await canvas.findByRole('complementary', {
      name: 'About Juno',
    });
    const width = details.clientWidth;
    const link = within(details).getByRole('link', {
      name: /^Which flaky test is next/,
    });
    await userEvent.click(link);
    const back = await canvas.findByRole('button', { name: 'Back to Juno' });
    await expect(back).toHaveFocus();
    await expect(details.clientWidth).toBe(width);
    await userEvent.click(back);
    await waitFor(() => expect(link).toHaveFocus());
    await expect(details.clientWidth).toBe(width);
  },
};

export const BackFromAnUnsentReply: Story = {
  play: async ({ canvas, userEvent }) => {
    const details = await canvas.findByRole('complementary', {
      name: 'About Juno',
    });
    const link = within(details).getByRole('link', {
      name: /^Which flaky test is next/,
    });
    await userEvent.click(link);
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Reply in the thread' }),
      'Not sent yet',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Back to Juno' }));
    // Until the thread is gone, so it opens anew.
    await waitFor(() => expect(canvas.queryByText('Not sent yet')).toBeNull());
    await userEvent.click(link);
    await waitFor(() => expect(canvas.getByText('Not sent yet')).toBeVisible());
    await userEvent.click(canvas.getByRole('button', { name: 'Back to Juno' }));
    await waitFor(() => expect(link).toHaveFocus());
  },
};

export const ArtifactFromThread: Story = {
  args: { at: 'juno?thread=juno_4' },
  play: async ({ canvas, userEvent }) => {
    const thread = await canvas.findByRole('complementary', { name: 'Thread' });
    await userEvent.type(
      within(thread).getByRole('textbox', { name: 'Reply in the thread' }),
      'Not sent yet',
    );
    await userEvent.click(
      within(thread).getByRole('link', { name: /^Flaky tests this month/ }),
    );
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Back to the thread' }),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole('textbox', { name: 'Reply in the thread' }),
      ).toHaveTextContent('Not sent yet'),
    );
  },
};

export const PanelHidden: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Hide panel' }),
    );
    await expect(
      await canvas.findByRole('button', { name: 'Show panel' }),
    ).toHaveFocus();
    await waitFor(() =>
      expect(
        canvas.queryByRole('complementary', { name: 'About Juno' }),
      ).toBeNull(),
    );
  },
};

export const ThreadFromHidden: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Hide panel' }),
    );
    await userEvent.click(canvas.getByRole('link', { name: /3 replies/ }));
    await userEvent.click(await canvas.findByRole('button', { name: 'Close' }));
    await expect(
      await canvas.findByRole('button', { name: 'Show panel' }),
    ).toBeVisible();
  },
};

export const ResizingThePanel: Story = {
  play: async ({ canvas, userEvent }) => {
    const details = await canvas.findByRole('complementary', {
      name: 'About Juno',
    });
    const handle = within(details).getByRole('separator');
    const before = details.clientWidth;
    handle.focus();
    await userEvent.keyboard('{ArrowLeft}');
    await waitFor(() => expect(details.clientWidth).toBe(before + 16));
    await userEvent.keyboard('{Home}');
    await waitFor(() => expect(details.clientWidth).toBe(before));
  },
};

export const FirstMessage: Story = {
  args: { pages: [FIRST_MESSAGE], growth: undefined },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/^Hi, I am Juno/)).toBeVisible();
  },
};
