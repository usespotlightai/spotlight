import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, screen, waitFor, within } from 'storybook/test';

import { noticePath } from '@/lib/inbox';
import { SLUG } from '@/mocks/world';
import {
  ASKED_NOTICE_ID,
  NAME_AGENT_NOTICE_ID,
  withAgentNotices,
} from '@/mocks/world/agent-notices';
import { withAgents } from '@/mocks/world/agents';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type NoticeArgs = {
  readonly notice: string;
};

const meta = {
  title: 'Inbox/Agent notices',
  ...pageStory<NoticeArgs>({
    states: ['data'],
    at: ({ notice }) => noticePath(SLUG, notice),
    args: { notice: ASKED_NOTICE_ID },
    argTypes: {
      notice: choice('Notice', {
        [ASKED_NOTICE_ID]: 'An agent asks',
        [NAME_AGENT_NOTICE_ID]: 'Name the agent',
      }),
    },
    world: ({ notice }) => {
      withAgentNotices();
      if (notice === ASKED_NOTICE_ID) withAgents();
    },
  }),
} satisfies Meta<PageArgs & NoticeArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AgentAsks: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Juno asks you' }),
    ).toBeVisible();
    await expect(canvas.getByRole('link', { name: 'Reply' })).toHaveAttribute(
      'href',
      expect.stringMatching(/\/agents\/juno$/),
    );
  },
};

export const NameYourAgent: Story = {
  args: { notice: NAME_AGENT_NOTICE_ID },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Name agent' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await waitFor(() =>
      expect(
        dialog.getByRole('heading', { name: 'Name your team’s agent' }),
      ).toBeVisible(),
    );
    // The notice is about one team, so there is no team to choose.
    await expect(dialog.queryByRole('button', { name: /^Team:/ })).toBeNull();
    await expect(
      dialog.getByRole('button', { name: 'Create agent' }),
    ).toBeDisabled();
  },
};

export const DismissingTheName: Story = {
  args: { notice: NAME_AGENT_NOTICE_ID },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Dismiss' }),
    );
    await waitFor(() =>
      expect(canvas.queryByRole('button', { name: 'Name agent' })).toBeNull(),
    );
  },
};

export const DismissFails: Story = {
  args: { notice: NAME_AGENT_NOTICE_ID, actions: 'fail' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Dismiss' }),
    );
    await expect(
      await canvas.findByText(
        'Sorry, the notice couldn’t be dismissed. Please try again.',
      ),
    ).toBeVisible();
  },
};
