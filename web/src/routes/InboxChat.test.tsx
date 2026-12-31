import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TeamAgent } from '@/lib/team-agent';
import { InboxChat } from '@/routes/InboxChat';
import { write } from '@/test/lexical';

const chat = vi.fn<(...args: unknown[]) => unknown>();
const chatError =
  vi.fn<() => { statusCode: number; message?: string } | null>();
const refetch = vi.fn();
const journal = vi.fn<(...args: unknown[]) => unknown>();
const journalFailures = vi.fn(() => 0);
const journalSomeLost = vi.fn(() => false);
const journalRefetch = vi.fn();

vi.mock('@/hooks/api/useChats', () => ({
  chatKeys: {
    one: () => ['chat'],
    journal: () => ['chat-journal'],
  },
}));

vi.mock('@/hooks/api/useChat', () => ({
  useChat: () => ({
    data: chat(),
    error: chatError(),
    isPending: chat() === undefined,
    errorUpdateCount: chatError() ? 1 : 0,
    isFetching: false,
    refetch,
  }),
}));

vi.mock('@/hooks/api/useChatJournal', () => ({
  useChatJournal: () => ({
    data: journal(),
    isPending: journal() === undefined,
    isFetching: false,
    errorUpdateCount: journalFailures(),
    someLost: journalSomeLost(),
    refetch: journalRefetch,
    demand: { runs: [], want: () => {} },
  }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
  }),
}));

vi.mock('@/hooks/api/useRunStream', () => ({ useRunStream: () => undefined }));

const markRead = vi.fn();

vi.mock('@/hooks/api/useMarkInboxChatRead', () => ({
  useMarkInboxChatRead: () => ({ mutate: markRead }),
}));

const send = vi.fn();

vi.mock('@/hooks/api/useSendChatMessage', () => ({
  useSendChatMessage: () => ({ mutate: send, isPending: false }),
}));

vi.mock('@/hooks/api/useStopChat', () => ({
  useStopChat: () => ({ mutate: vi.fn() }),
}));

const agents = vi.fn<() => unknown>();
const artifacts = vi.fn<() => unknown>();

vi.mock('@/hooks/api/useAgents', () => ({
  useAgents: () => ({
    data: agents(),
    isPending: agents() === undefined,
    errorUpdateCount: 0,
    isFetching: false,
    refetch: vi.fn(),
  }),
  useAgentsOfTeam: () => agents() ?? [],
}));

vi.mock('@/hooks/api/useArtifacts', () => ({
  useArtifacts: () => ({ data: artifacts() }),
}));

vi.mock('@/hooks/useAgentNeedsRunner', () => ({
  useAgentNeedsRunner: () => '',
}));

const juno: TeamAgent = {
  id: 'juno',
  name: 'Juno',
  role: '',
  look: { shape: 'flower', color: 'amber' },
  mood: 'idle',
  doing: null,
};

const planning = (over: Record<string, unknown> = {}) => ({
  id: 'chat_1',
  title: 'Plan the retries',
  scope: 'private',
  agentId: 'juno',
  targetStation: null,
  waiting: null,
  harness: 'claude-code',
  model: null,
  effort: null,
  repositories: [],
  createdAt: '2026-08-29T09:00:00.000Z',
  updatedAt: '2026-08-29T09:00:00.000Z',
  progress: null,
  runId: null,
  messages: [
    {
      position: 0,
      kind: 'message',
      body: 'Help me plan the retries.',
      at: '2026-08-29T09:00:00.000Z',
      author: { id: 'user_1', name: 'Leon', image: null },
      runId: null,
      attachments: [],
      traces: [{ taskId: 'task_9', title: 'Drain the stuck retry queues' }],
      proposal: null,
    },
  ],
  ...over,
});

const client = new QueryClient();

const page = () => (
  <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={['/w/acme/inbox/teams/team_1/chats/chat_1']}>
      <Routes>
        <Route
          path="/w/:slug/inbox/teams/:teamId/chats/:chatId"
          element={<InboxChat />}
        />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>
);

const renderChat = () => render(page());

describe('InboxChat', () => {
  beforeEach(() => {
    agents.mockReturnValue([juno]);
    artifacts.mockReturnValue([]);
    chat.mockReturnValue(planning());
    chatError.mockReturnValue(null);
    refetch.mockReset();
    markRead.mockReset();
    journal.mockReturnValue([]);
    journalFailures.mockReturnValue(0);
    journalSomeLost.mockReturnValue(false);
    journalRefetch.mockReset();
  });

  it('says when some of the agent’s replies could not be loaded, and tries them again', async () => {
    journalSomeLost.mockReturnValue(true);

    renderChat();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load some of the agent’s replies.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(journalRefetch).toHaveBeenCalledTimes(1);
  });

  describe('when the agent’s replies could not be loaded (QA R6-31)', () => {
    beforeEach(() => {
      journal.mockReturnValue(undefined);
      journalFailures.mockReturnValue(1);
    });

    it('says so, and keeps the messages that did load', () => {
      renderChat();

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Couldn’t load the agent’s replies.',
      );
      expect(screen.getByText('Help me plan the retries.')).toBeInTheDocument();
      expect(
        screen.getByRole('textbox', { name: 'Message Juno privately…' }),
      ).toBeInTheDocument();
    });

    it('tries again on request', async () => {
      renderChat();

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(journalRefetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('while it loads', () => {
    it('keeps the shape of the chat rather than calling it gone', () => {
      chat.mockReturnValue(undefined);

      renderChat();

      expect(
        screen.getByRole('status', { name: 'Loading chat' }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Chat not found/)).not.toBeInTheDocument();
    });

    it('waits for the work too, so it does not open up beneath the reader', () => {
      journal.mockReturnValue(undefined);

      renderChat();

      expect(
        screen.getByRole('status', { name: 'Loading chat' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('Help me plan the retries.'),
      ).not.toBeInTheDocument();
    });
  });

  it('keeps the page and the draft while the journal of a new run loads', async () => {
    chat.mockReturnValue(planning({ runId: 'run_1' }));
    const { rerender } = renderChat();
    const box = screen.getByRole('textbox', {
      name: 'Message Juno privately…',
    });
    await write(box, 'Draft');

    chat.mockReturnValue(planning({ runId: 'run_2' }));
    journal.mockReturnValue(undefined);
    rerender(page());

    expect(screen.queryByRole('status', { name: 'Loading chat' })).toBeNull();
    expect(
      screen.getByRole('textbox', { name: 'Message Juno privately…' }),
    ).toBe(box);
    expect(box).toHaveTextContent('Draft');
  });

  describe('when it could not be loaded', () => {
    beforeEach(() => {
      chat.mockReturnValue(undefined);
      chatError.mockReturnValue({ statusCode: 500 });
    });

    it('says so beneath a bar of its own, rather than calling the chat gone', () => {
      const { container } = renderChat();

      expect(container.querySelector('header')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Couldn’t load the chat.',
      );
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(screen.queryByText(/Chat not found/)).not.toBeInTheDocument();
    });

    it('tries again on request', async () => {
      renderChat();

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(refetch).toHaveBeenCalledTimes(1);
    });
  });

  it('says there is no such chat where the team has none by that id', () => {
    chat.mockReturnValue(undefined);
    chatError.mockReturnValue({ statusCode: 404, message: 'Not Found' });

    const { container } = renderChat();

    expect(container.querySelector('header')).toBeInTheDocument();
    expect(
      screen.getByText('Chat not found for this team.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Chat not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the team' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1',
    );
  });

  it('shows the messages sent to the agent', () => {
    renderChat();

    expect(screen.getByText('Help me plan the retries.')).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: 'Message Juno privately…' }),
    ).toBeInTheDocument();
  });

  it('shows the traces shared with the agent inside the message of the person, each leading to its trace', () => {
    renderChat();

    const trace = screen.getByRole('link', {
      name: /Drain the stuck retry queues/,
    });
    expect(trace).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/tasks/task_9/trace',
    );
    expect(trace.closest('p')).toHaveTextContent('Help me plan the retries.');
  });

  it('names the target station in the first message, leading to it', () => {
    chat.mockReturnValue(
      planning({
        targetStation: {
          lineId: 'line_1',
          lineKey: 'delivery',
          lineName: 'Delivery',
          stationId: 'station_spec',
          stationKey: 'spec',
          stationName: 'Spec',
        },
      }),
    );

    renderChat();

    expect(
      screen.getByRole('link', { name: 'Spec on Delivery' }),
    ).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1/stations/station_spec',
    );
  });

  it('names no station where the chat improves none', () => {
    renderChat();

    expect(
      document.querySelector('[data-kind="station"]'),
    ).not.toBeInTheDocument();
  });

  it('says who Juno is in a chat without messages', () => {
    chat.mockReturnValue(planning({ messages: [] }));

    renderChat();

    expect(screen.getByText(/^Say what you need/)).toBeInTheDocument();
  });

  it('names the agent in its header, leading to its page', () => {
    renderChat();

    expect(screen.getByRole('link', { name: 'Juno' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/agents/juno',
    );
  });

  it('opens what Juno published at its page, which has room for it', () => {
    journal.mockReturnValue([
      {
        runId: 'run_9',
        attempt: 1,
        steps: [
          {
            kind: 'message',
            text: 'Here is the plan.',
            startedAt: '2026-08-29T09:00:05.000Z',
          },
        ],
      },
    ]);
    artifacts.mockReturnValue([
      {
        id: 'artifact_1',
        title: 'Retry plan',
        versions: [
          { number: 1, runId: 'run_9', publishedAt: '2026-08-29T09:00:00Z' },
        ],
      },
    ]);

    renderChat();

    expect(screen.getByRole('link', { name: /^Retry plan/ })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/agents/juno/chats/chat_1?artifact=artifact_1',
    );
  });

  it('opens a chat from before every chat had an agent with the first of its team, marked as private', () => {
    chat.mockReturnValue(planning({ agentId: null }));

    renderChat();

    expect(screen.getByText('Help me plan the retries.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Private' })).toBeInTheDocument();
  });

  it('says there is no such chat once its agent is gone', () => {
    agents.mockReturnValue([]);

    renderChat();

    expect(
      screen.getByRole('heading', { name: 'Chat not found' }),
    ).toBeInTheDocument();
  });

  it('says the chat is queued, not working, while its run waits for a runner', () => {
    chat.mockReturnValue(planning({ progress: 'queued' }));

    renderChat();

    expect(
      screen.getByText('Queued. Waiting for an available runner.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/is working/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('says nothing of the kind while the agent is working', () => {
    chat.mockReturnValue(planning({ messages: [], progress: 'in-progress' }));

    renderChat();

    expect(screen.queryByText(/^Say what you need/)).not.toBeInTheDocument();
  });

  it('marks the chat read when it opens', () => {
    renderChat();

    expect(markRead).toHaveBeenCalledWith({
      slug: 'acme',
      teamId: 'team_1',
      chatId: 'chat_1',
    });
  });

  it('marks the chat read again once the agent has answered, while it stays open', () => {
    chat.mockReturnValue(planning({ progress: 'in-progress' }));
    const shown = renderChat();
    markRead.mockReset();

    chat.mockReturnValue(planning({ progress: null }));
    shown.rerender(page());

    expect(markRead).toHaveBeenCalledWith({
      slug: 'acme',
      teamId: 'team_1',
      chatId: 'chat_1',
    });
  });
});
