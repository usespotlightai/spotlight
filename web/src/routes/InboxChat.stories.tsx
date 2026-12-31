import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { inboxChatPath } from '@/lib/inbox';
import { PLATFORM_ID, SLUG } from '@/mocks/world';
import { choice, type PageArgs, pageStory } from '@/stories/application';

type ChatArgs = {
  readonly chat: string;
};

const meta = {
  title: 'Inbox/Chat',
  ...pageStory<ChatArgs>({
    states: ['data', 'loading', 'error'],
    at: ({ chat }) => inboxChatPath(SLUG, PLATFORM_ID, chat),
    args: { chat: 'chat_retries' },
    argTypes: {
      chat: choice('Chat', {
        chat_retries: 'Waiting for a decision',
        chat_rate_limits: 'Agent at work',
        chat_gone: 'Deleted chat',
      }),
    },
  }),
} satisfies Meta<PageArgs & ChatArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Chat: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Why do retries pile up?' }),
    ).toBeVisible();
    await expect(
      await canvas.findByRole('textbox', { name: 'Message Juno privately…' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Create task' }),
    ).toBeVisible();
  },
};

export const Working: Story = {
  args: { chat: 'chat_rate_limits' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', {
        name: 'Rate limiting for the public API',
      }),
    ).toBeVisible();
    await expect(
      await canvas.findByRole('button', { name: 'Stop' }),
    ).toBeVisible();
  },
};

export const NotFound: Story = {
  args: { chat: 'chat_gone' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Chat not found' }),
    ).toBeVisible();
  },
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Loading chat')).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load the chat.'),
    ).toBeVisible();
  },
};
