import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { inboxItemPath } from '@/lib/inbox';
import { SLUG } from '@/mocks/world';
import { ANSWERED_BY_AGENT_ID, withAgentView } from '@/mocks/world/agent-notes';
import { type PageArgs, pageStory } from '@/stories/application';

type AgentViewArgs = {
  readonly said: boolean;
};

const meta = {
  title: 'Inbox/Approval/Agent’s view',
  ...pageStory<AgentViewArgs>({
    states: ['data'],
    at: () => inboxItemPath(SLUG, ANSWERED_BY_AGENT_ID),
    args: { said: true },
    argTypes: { said: { name: 'Agent has said it', control: 'boolean' } },
    world: ({ said }) => withAgentView(said),
  }),
} satisfies Meta<PageArgs & AgentViewArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const WORDS = /^I recommend that you approve it/;

export const UnderTheRequest: Story = {
  play: async ({ canvas }) => {
    const tray = await canvas.findByRole('region', {
      name: /^Resolve the issue in Sentry/,
    });

    await expect(tray).toHaveTextContent('I recommend that you approve it.');
    await expect(
      await canvas.findByRole('button', {
        name: 'Approve sentry.resolve-issue',
      }),
    ).toBeEnabled();
    // Only there, and not once more in the conversation.
    await expect(canvas.getAllByRole('textbox', { name: /Juno/ })).toHaveLength(
      1,
    );
  },
};

export const NotSaidYet: Story = {
  args: { said: false },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', {
        name: 'Approve sentry.resolve-issue',
      }),
    ).toBeEnabled();
    await expect(canvas.queryByText(WORDS)).not.toBeInTheDocument();
  },
};
