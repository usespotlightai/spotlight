import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentThreadPane } from '@/components/features/agents/AgentThreadPane';
import { useAgentThreads } from '@/hooks/api/useAgentChats';
import { chatKeys } from '@/hooks/api/useChats';
import { type OpenChat, useOpenChat } from '@/hooks/api/useOpenChat';
import { queriesTouchedBy } from '@/hooks/useLiveStream';
import { listThreads } from '@/lib/api';
import type { TeamAgent } from '@/lib/team-agent';
import { chatWith } from '@/mocks/world/agent-pages';
import { partial } from '@/test/partial';

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  listThreads: vi.fn(),
}));
vi.mock('@/hooks/api/useOpenChat', () => ({ useOpenChat: vi.fn() }));
vi.mock('@/hooks/api/useReplyInThread', () => ({
  useReplyInThread: () => ({ isPending: false }),
}));
vi.mock('@/components/features/agents/OpenAgentChat', () => ({
  OpenAgentChat: () => <p>The conversation</p>,
}));

const { chat } = chatWith('juno', {
  id: 'chat_question',
  title: 'Which region?',
  scope: 'thread',
});

const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

const listing = (items: (typeof chat)[]) =>
  vi.mocked(listThreads).mockResolvedValue(
    partial<Awaited<ReturnType<typeof listThreads>>>({
      data: { items, next: null },
    }),
  );

describe('the thread of a question, which the list leaves out', () => {
  beforeEach(() => {
    vi.mocked(useOpenChat).mockReturnValue(partial<OpenChat>({ chat }));
  });

  it('opens by its address, with its own title', () => {
    render(
      <MemoryRouter>
        <AgentThreadPane
          slug="acme"
          teamId="team_1"
          agent={partial<TeamAgent>({ id: 'juno', name: 'Juno' })}
          id={chat.id}
          main={partial<OpenChat>({ chat: undefined })}
          threads={[]}
          artifacts={[]}
          backTo={null}
          onLeave={() => {}}
        />
      </MemoryRouter>,
    );

    expect(useOpenChat).toHaveBeenCalledWith('acme', 'team_1', chat.id);
    expect(
      screen.getByRole('heading', { name: 'Which region?' }),
    ).toBeInTheDocument();
    expect(screen.getByText('The conversation')).toBeInTheDocument();
  });

  it.each([
    ['this person', () => [chatKeys.forTeam('team_1')]],
    [
      'somebody else',
      () => queriesTouchedBy({ topic: 'chat', ids: { chatId: chat.id } }),
    ],
  ])('is in the list as soon as %s wrote there', async (_who, touched) => {
    const queryClient = client();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    listing([]);
    const { result } = renderHook(
      () => useAgentThreads('team_1', 'juno', true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.data).toEqual([]));

    listing([chat]);
    await Promise.all(
      touched().map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
    await waitFor(() =>
      expect(result.current.data?.map(({ id }) => id)).toEqual([chat.id]),
    );
  });
});
