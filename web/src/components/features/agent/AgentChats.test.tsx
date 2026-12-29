import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentChats } from '@/components/features/agent/AgentChats';
import type { ChatSummary } from '@/lib/chat';

const chats = vi.fn<(...args: unknown[]) => unknown>();
const failing = vi.fn<() => boolean>();
const refetch = vi.fn();
const older = vi.fn<(...args: unknown[]) => unknown>();
const load = vi.fn();

vi.mock('@/hooks/api/useChats', () => ({
  useChats: () => ({
    data: chats(),
    isPending: chats() === undefined,
    errorUpdateCount: failing() ? 1 : 0,
    isFetching: false,
    refetch,
    more: { available: older(), loading: false, load },
  }),
}));

const chat: ChatSummary = {
  id: 'chat_1',
  title: 'Rate limiting for the public API',
  harness: 'claude-code',
  model: null,
  effort: null,
  repositories: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  progress: null,
  waiting: null,
  waitingForYou: false,
  targetStation: null,
  scope: 'private',
  agentId: null,
  startedFrom: null,
  unread: false,
};

const showing = () =>
  render(
    <MemoryRouter>
      <AgentChats slug="acme" teamId="team_1" />
    </MemoryRouter>,
  );

beforeEach(() => {
  chats.mockReturnValue([chat]);
  failing.mockReturnValue(false);
  older.mockReturnValue(false);
  load.mockClear();
  refetch.mockClear();
});

describe('AgentChats', () => {
  it('marks a chat that waits for you, and one that is in progress', () => {
    chats.mockReturnValue([
      { ...chat, id: 'chat_1', waitingForYou: true },
      { ...chat, id: 'chat_2', title: 'Second', progress: 'in-progress' },
      { ...chat, id: 'chat_3', title: 'Third' },
    ]);
    showing();

    expect(screen.getAllByText('Waiting for you')).toHaveLength(1);
    expect(screen.getAllByText('In progress')).toHaveLength(1);
  });

  it('lists the team’s chats, each leading to its conversation', () => {
    showing();

    expect(
      screen.getByRole('link', { name: 'Rate limiting for the public API' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/agent/chat_1');
  });

  it('keeps the shape of a chat while they load', () => {
    chats.mockReturnValue(undefined);
    showing();

    expect(
      screen.getByRole('status', { name: 'Loading chats' }),
    ).toBeInTheDocument();
  });

  it('says the chats could not be loaded, and tries again on request', async () => {
    chats.mockReturnValue(undefined);
    failing.mockReturnValue(true);
    showing();

    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load chats.');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetch).toHaveBeenCalled();
  });

  it('keeps the chats it has when a later refresh fails', () => {
    failing.mockReturnValue(true);
    showing();

    expect(
      screen.getByText('Rate limiting for the public API'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a chat whose run waits for a runner as queued, the same as on the board', () => {
    chats.mockReturnValue([{ ...chat, progress: 'queued' }]);

    showing();

    expect(screen.getByText('Queued')).toBeInTheDocument();
    expect(screen.queryByText('In progress')).not.toBeInTheDocument();
  });
});
