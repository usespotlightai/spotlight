import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor } from 'storybook/test';

import { choice, type PageArgs, pageStory } from '@/stories/application';

const chats = '/w/acme/team/team_platform/agent';

type ChatArgs = {
  readonly chat: string;
};

const meta = {
  title: 'Team/Agent/Chat',
  ...pageStory<ChatArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ chat }) => `${chats}/${chat}`,
    args: { chat: 'chat_retries' },
    argTypes: {
      chat: choice('Chat', {
        chat_retries: 'Planning tasks',
        chat_small_prs: 'Improving a station',
        chat_pasted_log: 'Long message',
        chat_long_proposal: 'Long proposal',
        chat_long: 'Long conversation',
        chat_steps_unloaded: 'Older steps still loading',
        chat_proposal_states: 'Every proposal state',
        chat_pull_request: 'A pull request of its own',
        chat_setting_up: 'Setting up the workspace',
        chat_failed_run: 'A run that failed',
      }),
    },
  }),
} satisfies Meta<PageArgs & ChatArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const headed =
  (heading: string): Story['play'] =>
  async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: heading }),
    ).toBeVisible();
  };

const shows =
  (text: string | RegExp): Story['play'] =>
  async ({ canvas }) => {
    await expect(await canvas.findByText(text)).toBeVisible();
  };

const reply = async (
  canvas: Parameters<NonNullable<Story['play']>>[0]['canvas'],
  userEvent: Parameters<NonNullable<Story['play']>>[0]['userEvent'],
) => {
  await userEvent.type(
    await canvas.findByRole('textbox', { name: 'Message the agent' }),
    'More please',
  );
  await userEvent.click(canvas.getByRole('button', { name: 'Send' }));
};

export const Chat: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Why do retries pile up?' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Task created' }),
    ).toBeVisible();
  },
};

export const Repositories: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Repositories' }),
    );
    const menu = await screen.findByRole('menu');
    await waitFor(() => expect(menu).toBeVisible());
    await expect(menu).toHaveTextContent('acme/worker');
  },
};

export const ImprovingAStation: Story = {
  args: { chat: 'chat_small_prs' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Make Implementation keep pull requests small',
      }),
    ).toBeVisible();
    await expect(canvas.getByText('Implementation on Delivery')).toBeVisible();
  },
};

export const LongMessage: Story = {
  args: { chat: 'chat_pasted_log' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: /^Show the whole/ }),
    ).toBeVisible();
  },
};

export const LongProposal: Story = {
  args: { chat: 'chat_long_proposal' },
  play: headed('Done when'),
};

export const LongConversation: Story = {
  args: { chat: 'chat_long' },
  play: shows('Do pass 64.'),
};

export const ProposalStates: Story = {
  args: { chat: 'chat_proposal_states' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: /^Replaced by/ }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: /Creating task…$/ }),
    ).toBeVisible();
  },
};

export const PullRequest: Story = {
  args: { chat: 'chat_pull_request' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Send this task to the line?',
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Send to line' }),
    ).toBeVisible();
  },
};

export const ReplacedProposalOpened: Story = {
  args: { chat: 'chat_proposal_states' },
  play: async ({ canvas, userEvent }) => {
    const [replaced] = await canvas.findAllByRole('button', {
      name: 'Show the proposal',
    });
    await userEvent.click(replaced);
    await expect(
      await canvas.findByRole('button', { name: 'Hide the proposal' }),
    ).toBeVisible();
  },
};

export const ProposalDismissing: Story = {
  args: { chat: 'chat_proposal_states' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: /Check webhook signatures on the raw body/,
      }),
    );
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Dismiss' }),
    );
    await expect(
      await canvas.findByPlaceholderText('Tell the agent why (optional)'),
    ).toHaveFocus();
  },
};

export const DismissedProposalOpened: Story = {
  args: { chat: 'chat_proposal_states' },
  play: async ({ canvas, userEvent }) => {
    const toggles = await canvas.findAllByRole('button', {
      name: 'Show the proposal',
    });
    await userEvent.click(toggles[1]);
    await expect(
      await canvas.findByText('Reason: Our logs are already too noisy'),
    ).toBeVisible();
  },
};

export const ProposalRestored: Story = {
  args: { chat: 'chat_proposal_states' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: 'Restore Log every rejected webhook',
      }),
    );
    await waitFor(() =>
      expect(
        canvas.queryByRole('button', {
          name: 'Restore Log every rejected webhook',
        }),
      ).toBeNull(),
    );
    await expect(
      canvas.getByRole('region', { name: 'Log every rejected webhook' }),
    ).toBeVisible();
  },
};

export const SettingUp: Story = {
  args: { chat: 'chat_setting_up' },
  play: shows(/^Running setup/),
};

export const FailedRun: Story = {
  args: { chat: 'chat_failed_run' },
  play: shows('Run failed'),
};

export const StepsLoading: Story = {
  args: { chat: 'chat_steps_unloaded' },
  play: async ({ canvas }) => {
    (await canvas.findByText('Do pass 61.')).scrollIntoView();
    const pending = await canvas.findAllByText('Loading');
    await expect(pending.at(-1)).toBeVisible();
  },
};

export const Replying: Story = {
  play: async ({ canvas, userEvent }) => {
    await reply(canvas, userEvent);
    const answer = await canvas.findByText(
      /^Here is how I would break this down/,
    );
    await waitFor(() => expect(answer).toBeVisible());
  },
};

export const ReplyFails: Story = {
  args: { actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await reply(canvas, userEvent);
    await expect(
      await screen.findByRole('heading', {
        name: 'Sorry, that could not be saved. Please try again.',
      }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: shows('Loading chat'),
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load the chat.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
