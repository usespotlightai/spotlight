import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fireEvent, screen, waitFor, within } from 'storybook/test';

import {
  agentPages,
  withAgentPages,
  withLongAgentChats,
  withQueuedAgent,
} from '@/mocks/world/agent-pages';
import { withAgents } from '@/mocks/world/agents';
import { PROPOSED, RATE_LIMITS, withGoal } from '@/mocks/world/goals';
import { choice, pageStory, type PageArgs } from '@/stories/application';

const AGENTS = '/w/acme/team/team_platform/agents';

const WHERE = {
  juno: 'Agent at work',
  milo: 'Agent waiting for an approval',
  pip: 'Paused agent, nothing said yet',
  'juno/chats/chat_cache': 'Private chat',
  'juno/chats/new': 'New private chat',
  'juno/chats/gone': 'Deleted private chat',
  'juno?thread=chat_juno_thread': 'Thread',
  'juno?thread=new': 'New thread',
  'juno/threads/chat_juno_thread': 'Thread on its own page',
  'juno/threads/new': 'New thread on its own page',
  'juno/chats/chat_juno_thread': 'Thread, by its old address',
  'juno?thread=chat_juno_question': 'Thread of a question',
  'juno/chats/chat_juno_question': 'Thread of a question, by its old address',
  'juno/threads/chat_juno_question': 'Thread of a question, on its own page',
  'juno?notebook': 'Notebook',
  'juno?goal=goal_rate_limits': 'Goal',
  gone: 'Deleted agent',
};

type AgentPageArgs = { where: keyof typeof WHERE };

const meta = {
  title: 'Team/Agents/Agent page',
  ...pageStory<AgentPageArgs>({
    at: ({ where }) => `${AGENTS}/${where}`,
    args: { where: 'juno' },
    argTypes: { where: choice('Page', WHERE) },
    world: withAgentPages,
  }),
} satisfies Meta<PageArgs & AgentPageArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Working: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Reading last night’s failed builds…'),
    ).toBeVisible();
    await expect(
      await canvas.findByText(/^Two tests cause most of it/),
    ).toBeVisible();
  },
};

export const Queued: Story = {
  beforeEach: () => withQueuedAgent(),
  play: async ({ canvas }) => {
    const about = within(
      await canvas.findByRole('complementary', { name: 'About Juno' }),
    );
    await expect(await about.findByText('Queued')).toBeVisible();
    await expect(
      await canvas.findByText(/^Queued\. No online host can start image/),
    ).toBeVisible();
    await expect(canvas.queryByText('Thinking…')).toBeNull();
  },
};

export const PrivateChatQueued: Story = {
  args: { where: 'juno/chats/chat_cache' },
  beforeEach: () => {
    withQueuedAgent();
    agentPages().presence.juno = { mood: 'idle' };
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Queued\. No online host can start image/),
    ).toBeVisible();
    const about = within(
      canvas.getByRole('complementary', { name: 'About Juno' }),
    );
    await expect(about.getByText('Ready')).toBeVisible();
  },
};

export const WaitingForApproval: Story = {
  args: { where: 'milo' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /^Approve/ }),
    );
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: /^Approve/ })).toBeNull(),
    );
  },
};

export const NothingSaidYet: Story = {
  args: { where: 'pip' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/^Say what you need/)).toBeVisible();
  },
};

export const SwitchingAgents: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('link', { name: /^Milo Waiting for you/ }),
    );
    await expect(
      await canvas.findByRole('heading', { level: 1, name: 'Milo' }),
    ).toBeVisible();
  },
};

export const ManyAgents: Story = {
  beforeEach: () => withAgents(),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('link', { name: 'All agents' }),
    );
    await expect(
      await canvas.findByRole('heading', { level: 1, name: 'Agents' }),
    ).toBeVisible();
  },
};

export const ArtifactOpen: Story = {
  play: async ({ canvas, userEvent }) => {
    const about = await canvas.findByRole('complementary', {
      name: 'About Juno',
    });
    const { width } = about.getBoundingClientRect();
    await userEvent.click(
      await within(about).findByRole('link', {
        name: /^Flaky tests this month/,
      }),
    );
    await waitFor(() =>
      expect(
        canvas.getByText(
          'Four tests caused 31 of the 38 red builds this month.',
        ),
      ).toBeVisible(),
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Version' }));
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: /^Version 2/ }),
    );
    await waitFor(() =>
      expect(
        canvas.getByText(
          'Three tests caused 22 of the 27 red builds this month.',
        ),
      ).toBeVisible(),
    );
    await expect(
      canvas
        .getByRole('complementary', { name: 'Flaky tests this month' })
        .getBoundingClientRect().width,
    ).toBe(width);
  },
};

export const GoalProposed: Story = {
  beforeEach: () => withGoal(PROPOSED),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Approve goal' }),
    );
    const about = within(
      canvas.getByRole('complementary', { name: 'About Juno' }),
    );
    await expect(await about.findByText('In progress')).toBeVisible();
  },
};

export const GoalOpen: Story = {
  args: { where: 'juno?goal=goal_rate_limits' },
  beforeEach: () => withGoal(RATE_LIMITS),
  play: async ({ canvas }) => {
    await waitFor(() =>
      expect(canvas.getByText('$41.20 of $200')).toBeVisible(),
    );
  },
};

export const ThreadOpen: Story = {
  args: { where: 'juno?thread=chat_juno_thread' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Reply in the thread' }),
      'Thank you both',
    );
    await userEvent.keyboard('{Enter}');
    await expect(await canvas.findByText('Thank you both')).toBeVisible();
    const thread = await canvas.findByRole('complementary', { name: 'Thread' });
    await expect(within(thread).getByText(/^\d+ repl(y|ies)$/)).toBeVisible();
  },
};

export const ThreadByItsOldAddress: Story = {
  args: { where: 'juno/chats/chat_juno_thread' },
  play: async ({ canvas }) => {
    const thread = await canvas.findByRole('complementary', { name: 'Thread' });
    await waitFor(() =>
      expect(
        within(thread).getByRole('textbox', { name: 'Reply in the thread' }),
      ).toBeVisible(),
    );
    await expect(
      canvas.getByRole('textbox', { name: 'Message Juno…' }),
    ).toBeVisible();
    await expect(canvas.queryByRole('img', { name: 'Private' })).toBeNull();
  },
};

const QUESTION = 'Which region should the backup use?';

export const ThreadOfAQuestion: Story = {
  args: { where: 'juno?thread=chat_juno_question' },
  play: async ({ canvas, userEvent }) => {
    const heading = await canvas.findByRole('heading', { name: QUESTION });
    await waitFor(() => expect(heading).toBeVisible());
    await expect(
      await canvas.findByText(/^I passed this on to your team/),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Back to Juno' }));
    const about = within(
      await canvas.findByRole('complementary', { name: 'About Juno' }),
    );
    await waitFor(() =>
      expect(
        about.getByRole('link', { name: /^Which flaky test is next/ }),
      ).toBeVisible(),
    );
    // It is not in the list, as nobody wrote there yet.
    await expect(
      about.queryByRole('link', { name: /^Which region/ }),
    ).toBeNull();
  },
};

// Notices from before led there for a proposal or an approval.
export const ThreadOfAQuestionByItsOwnAddress: Story = {
  args: { where: 'juno/chats/chat_juno_question' },
  play: async ({ canvas }) => {
    const heading = await canvas.findByRole('heading', { name: QUESTION });
    await waitFor(() => expect(heading).toBeVisible());
    await expect(
      await canvas.findByText(/^I passed this on to your team/),
    ).toBeVisible();
  },
};

// The list leaves it out, so its title comes from the thread.
export const ThreadOfAQuestionOnItsOwnPage: Story = {
  args: { where: 'juno/threads/chat_juno_question' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^I passed this on to your team/),
    ).toBeVisible();
    await waitFor(() =>
      expect(tabs().getByRole('button', { name: QUESTION })).toBeVisible(),
    );
  },
};

export const WritingInTheThreadOfAQuestion: Story = {
  args: { where: 'juno?thread=chat_juno_question' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Reply in the thread' }),
      'Take the one in Frankfurt',
    );
    await userEvent.keyboard('{Enter}');
    await expect(
      await canvas.findByText('Take the one in Frankfurt'),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Back to Juno' }));
    const about = within(
      await canvas.findByRole('complementary', { name: 'About Juno' }),
    );
    await waitFor(() =>
      expect(about.getByRole('link', { name: /^Which region/ })).toBeVisible(),
    );
  },
};

export const LongConversation: Story = {
  beforeEach: () => withLongAgentChats(),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Four times this month/),
    ).toBeVisible();
    await expect(
      canvas.getByRole('textbox', { name: 'Message Juno…' }),
    ).toBeVisible();
  },
};

export const LongThread: Story = {
  args: { where: 'juno?thread=chat_juno_thread' },
  beforeEach: () => withLongAgentChats(),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('11 replies')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        canvas.getByRole('textbox', { name: 'Reply in the thread' }),
      ).toBeVisible(),
    );
  },
};

export const StartingAThread: Story = {
  play: async ({ canvas, userEvent }) => {
    const [reply] = await canvas.findAllByRole('link', {
      name: /^Reply to/,
    });
    await userEvent.click(reply);
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Reply in the thread' }),
      'Take the login test first',
    );
    await userEvent.keyboard('{Enter}');
    const thread = await canvas.findByRole('complementary', { name: 'Thread' });
    await waitFor(() =>
      expect(
        within(thread).getAllByText('Take the login test first').at(-1),
      ).toBeVisible(),
    );
  },
};

export const NewThread: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('link', { name: 'New thread' }),
    );
    const panel = await canvas.findByRole('complementary', {
      name: 'New thread',
    });
    const message = within(panel).getByRole('textbox', {
      name: 'First message',
    });
    await waitFor(() => expect(message).toHaveFocus());
    await userEvent.type(message, 'Why are deploys slow?');
    await userEvent.keyboard('{Enter}');
    const thread = await canvas.findByRole('complementary', { name: 'Thread' });
    await waitFor(() =>
      expect(
        within(thread).getByRole('heading', { name: 'Why are deploys slow?' }),
      ).toBeVisible(),
    );
    await waitFor(() =>
      expect(
        within(thread).getByRole('textbox', { name: 'Reply in the thread' }),
      ).toHaveFocus(),
    );
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Back to Juno' }),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole('link', { name: /^Why are deploys slow/ }),
      ).toBeVisible(),
    );
    await waitFor(() =>
      expect(canvas.getByRole('link', { name: 'New thread' })).toHaveFocus(),
    );
  },
};

export const WritingANewThread: Story = {
  args: { where: 'juno?thread=new' },
};

const tabs = () => within(screen.getByRole('navigation', { name: 'Tabs' }));

export const ThreadPage: Story = {
  args: { where: 'juno/threads/chat_juno_thread' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('textbox', { name: 'Reply in the thread' }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('complementary', { name: 'Thread' }),
    ).toBeNull();
    await expect(
      canvas.queryByRole('textbox', { name: 'Message Juno…' }),
    ).toBeNull();
  },
};

export const NewThreadPage: Story = {
  args: { where: 'juno/threads/new' },
  play: async ({ canvas, userEvent }) => {
    const message = await canvas.findByRole('textbox', {
      name: 'First message',
    });
    await waitFor(() => expect(message).toHaveFocus());
    await userEvent.type(message, 'Why are deploys slow?');
    await userEvent.keyboard('{Enter}');
    await waitFor(() =>
      expect(
        canvas.getByRole('textbox', { name: 'Reply in the thread' }),
      ).toHaveFocus(),
    );
    await waitFor(() =>
      expect(
        tabs().getByRole('button', { name: 'Why are deploys slow?' }),
      ).toBeVisible(),
    );
  },
};

export const ThreadInANewTab: Story = {
  play: async ({ canvas, userEvent }) => {
    await fireEvent.contextMenu(
      await canvas.findByRole('link', { name: /^Release 2\.0/ }),
      { clientX: 40, clientY: 60 },
    );
    (await screen.findByRole('menuitem', { name: 'Open in' })).focus();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'New tab' })).toHaveFocus(),
    );
    await userEvent.keyboard('{Enter}');
    await expect(
      await tabs().findByRole('button', { name: 'Release 2.0' }),
    ).toBeVisible();
    await expect(tabs().getByRole('button', { name: 'Juno' })).toBeVisible();
  },
};

export const ThreadDraggedToTheTabs: Story = {
  play: async ({ canvas }) => {
    const link = await canvas.findByRole('link', { name: /^Release 2\.0/ });
    const strip = canvas
      .getByRole('navigation', { name: 'Tabs' })
      .getBoundingClientRect();
    const from = link.getBoundingClientRect();
    const start = { clientX: from.x + 20, clientY: from.y + 5 };
    const end = { clientX: strip.x + 300, clientY: strip.y + 10 };

    await fireEvent.pointerDown(link, { ...start, isPrimary: true, button: 0 });
    await fireEvent.pointerMove(document, {
      ...start,
      clientY: start.clientY - 20,
    });
    await waitFor(async () => {
      await fireEvent.pointerMove(document, end);
      await expect(
        document.querySelector('[data-slot="arriving-tab"]'),
      ).not.toBeNull();
    });
    await fireEvent.pointerUp(document, end);
    await expect(
      await tabs().findByRole('button', { name: 'Release 2.0' }),
    ).toBeVisible();
  },
};

export const ThreadDroppedWhereItWas: Story = {
  play: async ({ canvas }) => {
    const link = await canvas.findByRole('link', { name: /^Release 2\.0/ });
    const from = link.getBoundingClientRect();
    const at = { clientX: from.x + 20, clientY: from.y + 5 };

    await fireEvent.pointerDown(link, { ...at, isPrimary: true, button: 0 });
    await fireEvent.pointerMove(document, { ...at, clientY: at.clientY + 30 });
    await fireEvent.pointerMove(document, at);
    await fireEvent.pointerUp(document, at);
    await expect(
      tabs().queryByRole('button', { name: 'Release 2.0' }),
    ).toBeNull();
    await expect(
      canvas.queryByRole('complementary', { name: 'Thread' }),
    ).toBeNull();
  },
};

export const OlderThreads: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Older threads' }),
    );
    await expect(
      await canvas.findByRole('link', { name: /^Who reviews on Fridays/ }),
    ).toBeVisible();
  },
};

export const NoThreads: Story = {
  args: { where: 'milo' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No threads yet')).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'New thread' }),
    ).toBeVisible();
  },
};

export const PrivateChat: Story = {
  args: { where: 'juno/chats/chat_cache' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Explain our build cache' }),
    ).toBeVisible();
    await expect(canvas.getByRole('img', { name: 'Private' })).toBeVisible();
    await expect(
      await canvas.findByText(/^Each step saves its result/),
    ).toBeVisible();
  },
};

export const NewPrivateChat: Story = {
  args: { where: 'juno/chats/new' },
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

export const NoPrivateChats: Story = {
  args: { where: 'milo' },
  play: async ({ canvas, userEvent }) => {
    await expect(await canvas.findByText('No private chats yet')).toBeVisible();
    await userEvent.click(canvas.getByRole('link', { name: 'New chat' }));
    await expect(
      await canvas.findByRole('link', { name: 'New chat', current: 'page' }),
    ).toBeVisible();
  },
};

export const OlderChats: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Older chats' }),
    );
    await expect(
      await canvas.findByRole('link', {
        name: 'Why did build 8790 take an hour?',
      }),
    ).toBeVisible();
  },
};

export const ChatNotFound: Story = {
  args: { where: 'juno/chats/gone' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', { name: 'Open team chat' }),
    ).toBeVisible();
  },
};

export const AgentNotFound: Story = {
  args: { where: 'gone' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('link', { name: 'Open agents' }),
    ).toBeVisible();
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

export const SendingFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    const message = await canvas.findByRole('textbox', {
      name: 'Message Juno…',
    });
    await userEvent.type(message, 'Thanks, Juno');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(message).toHaveTextContent('Thanks, Juno'));
  },
};

export const QuietChecks: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /^Checked 2 times/ }),
    );
    await expect(
      await canvas.findByText(/All 14 builds of the night were green/),
    ).toBeVisible();
  },
};

export const Summary: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /summar/ }),
    );
    await expect(await canvas.findByText('Open requests')).toBeVisible();
  },
};

export const ReadingTheNotebook: Story = {
  args: { where: 'juno?notebook' },
  play: async ({ canvas }) => {
    await waitFor(() =>
      expect(canvas.getByText(/Tom wants a smaller test/)).toBeVisible(),
    );
  },
};

export const EditingTheNotebook: Story = {
  args: { where: 'juno?notebook' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Edit notebook' }),
    );
    const notes = await canvas.findByRole('textbox', {
      name: 'Notebook of Juno',
    });
    await userEvent.clear(notes);
    await userEvent.type(notes, 'The export runner has 4 GB.');
    await userEvent.click(
      canvas.getByRole('button', { name: 'Save notebook' }),
    );
    await expect(
      await canvas.findByRole('button', { name: 'Edit notebook' }),
    ).toBeVisible();
    await waitFor(() =>
      expect(canvas.getByText('The export runner has 4 GB.')).toBeVisible(),
    );
  },
};

export const RestoringTheNotebook: Story = {
  args: { where: 'juno?notebook' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Version' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: /^Version 1/ }),
    );
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Restore version' }),
    );
    await expect(
      await canvas.findByRole('button', { name: 'Edit notebook' }),
    ).toBeVisible();
    await expect(canvas.queryByText(/Tom wants a smaller test/)).toBeNull();
  },
};

export const EmptyNotebook: Story = {
  args: { where: 'juno?notebook' },
  beforeEach: () => {
    agentPages().notebooks = {};
  },
  play: async ({ canvas }) => {
    await waitFor(() =>
      expect(canvas.getByText('Nothing in the notebook yet')).toBeVisible(),
    );
  },
};

export const CancelingAPlan: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /Check the export runner$/ }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Cancel' }),
    );
    await waitFor(() =>
      expect(canvas.queryByText('Check the export runner')).toBeNull(),
    );
  },
};

export const ResumingAPlan: Story = {
  play: async ({ canvas, userEvent }) => {
    await expect(
      await canvas.findByText(/^Friday at .+, paused$/),
    ).toBeVisible();
    await userEvent.click(
      await canvas.findByRole('button', { name: /Sum up the week$/ }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Resume' }),
    );
    await waitFor(() => expect(canvas.queryByText(/paused$/)).toBeNull());
    await expect(canvas.getByText(/^Friday at /)).toBeVisible();
  },
};

export const NotOnItsTeam: Story = {
  beforeEach: () => {
    agentPages().presence = { juno: { mainChatId: null } };
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('This chat is for the Platform team'),
    ).toBeVisible();
    await expect(canvas.queryByText('Private chats')).toBeNull();
  },
};

export const CancelingATask: Story = {
  play: async ({ canvas, userEvent }) => {
    await canvas.findByText(/^Two tests cause most of it/);
    const [cancel] = await canvas.findAllByRole('button', {
      name: /^Cancel /,
    });
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeVisible());
  },
};

export const NotebookTooLong: Story = {
  args: { where: 'juno?notebook' },
  beforeEach: () => {
    const [first] = agentPages().notebooks.juno ?? [];
    agentPages().notebooks.juno = [{ ...first, body: 'x'.repeat(8_001) }];
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Edit notebook' }),
    );
    await expect(await canvas.findByRole('alert')).toHaveTextContent(/8,?000/);
    await expect(
      canvas.getByRole('button', { name: 'Save notebook' }),
    ).toBeDisabled();
  },
};

export const NothingAroundYet: Story = {
  args: { state: 'empty' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { level: 1, name: 'Juno' }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading agent' }),
    ).toBeVisible();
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

export const ThreadAndBack: Story = {
  play: async ({ canvas, userEvent }) => {
    const details = await canvas.findByRole('complementary', {
      name: 'About Juno',
    });
    const width = details.clientWidth;
    const link = await within(details).findByRole('link', {
      name: /^Which flaky test is next/,
    });
    await userEvent.click(link);
    const back = await canvas.findByRole('button', { name: 'Back to Juno' });
    await expect(back).toHaveFocus();
    await expect(details.clientWidth).toBe(width);
    await userEvent.click(back);
    await waitFor(() => expect(link).toHaveFocus());
  },
};

// The new thread that was open before has nothing to do with it.
export const ThreadOpenedInPlaceOfANewOne: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('link', { name: 'New thread' }),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole('textbox', { name: 'First message' }),
      ).toHaveFocus(),
    );
    const replies = await canvas.findByRole('link', {
      name: /^Open thread: Which flaky test is next/,
    });
    await userEvent.click(replies);
    await canvas.findByRole('textbox', { name: 'Reply in the thread' });
    // The new one leaves the panel a moment later.
    await waitFor(() =>
      expect(
        canvas.getAllByRole('button', { name: 'Back to Juno' }),
      ).toHaveLength(1),
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Back to Juno' }));
    await waitFor(() => expect(replies).toHaveFocus());
  },
};

export const BackFromAnUnsentReply: Story = {
  play: async ({ canvas, userEvent }) => {
    const details = await canvas.findByRole('complementary', {
      name: 'About Juno',
    });
    const link = await within(details).findByRole('link', {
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
