import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentComposer } from '@/components/features/agents/AgentComposer';
import type { Chat } from '@/lib/chat';
import { pressEnter, textOf, write } from '@/test/lexical';
import { partial } from '@/test/partial';

const sent = vi.fn<
  (
    input: unknown,
    options: {
      onSuccess: (data?: unknown) => void;
      onError: (error: Error) => void;
    },
  ) => void
>();

vi.mock('@/hooks/useMentions', () => ({ useMentions: () => [] }));

vi.mock('@/hooks/api/useStopChat', () => ({
  useStopChat: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/api/useSession', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user_1',
        name: 'Sam Rivera',
        email: 'sam@acme.test',
        image: null,
      },
    },
  }),
}));
vi.mock('@/hooks/api/useSendChatMessage', () => ({
  useSendChatMessage: () => ({ mutate: sent, isPending: false }),
}));

const chat = (id: string, overrides: Partial<Chat> = {}): Chat =>
  partial<Chat>({
    id,
    harness: 'claude-code',
    model: null,
    effort: null,
    repositories: [],
    progress: null,
    messages: [],
    ...overrides,
  });

const showing = (shown: Chat) =>
  render(
    <AgentComposer
      slug="acme"
      teamId="team_1"
      chat={shown}
      draftKey={`agent:juno:${shown.id}`}
      label="Message Juno"
      placeholder="Message Juno"
    />,
  );

const box = () => screen.getByRole('textbox', { name: 'Message Juno' });

beforeEach(() => {
  localStorage.clear();
  sent.mockReset();
});

describe('AgentComposer', () => {
  it('brings back the reply that was being written', async () => {
    showing(chat('chat_1'));
    await write(box(), 'Half a reply');
    cleanup();
    showing(chat('chat_1'));

    expect(textOf(box())).toBe('Half a reply');
  });

  it('keeps the reply of one chat out of another', async () => {
    showing(chat('chat_1'));
    await write(box(), 'For one');
    cleanup();
    showing(chat('chat_2'));
    await write(box(), 'For two');
    cleanup();

    showing(chat('chat_1'));
    expect(textOf(box())).toBe('For one');
    cleanup();
    showing(chat('chat_2'));
    expect(textOf(box())).toBe('For two');
  });

  it('leaves the model to the agent', async () => {
    showing(chat('chat_1', { model: 'sonnet' }));
    await write(box(), 'Hi');
    await pressEnter(box());

    const [input] = sent.mock.calls[0] ?? [];
    expect(input).not.toHaveProperty('model');
    expect(input).not.toHaveProperty('effort');
  });

  it('shows the reply in the chat as its writer sent it', async () => {
    showing(chat('chat_1'));
    await write(box(), 'Retry twice');
    await pressEnter(box());

    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({
        shown: {
          body: 'Retry twice',
          attachments: [],
          author: { id: 'user_1', name: 'Sam Rivera', image: null },
        },
      }),
      expect.anything(),
    );
  });

  it('empties the box when a reply is sent', async () => {
    showing(chat('chat_1'));
    await write(box(), 'Done');
    await pressEnter(box());
    cleanup();
    showing(chat('chat_1'));

    expect(textOf(box())).toBe('');
  });

  it('puts the reply back after the server refused it', async () => {
    sent.mockImplementation((_input, { onError }) =>
      onError(new Error('refused')),
    );
    showing(chat('chat_1'));
    await write(box(), 'Done');
    await pressEnter(box());

    await waitFor(() => expect(textOf(box())).toBe('Done'));
  });
});
