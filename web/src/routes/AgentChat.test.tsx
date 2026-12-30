import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  type Location,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentChat } from '@/routes/AgentChat';

type Found = {
  data?: unknown;
  error?: { statusCode: number };
};

const refetch = vi.fn();
const found = (query: Found) => ({
  data: query.data,
  error: query.error ?? null,
  isPending: query.data === undefined,
  errorUpdateCount: query.error ? 1 : 0,
  isFetching: false,
  refetch,
});

const chat = vi.fn<() => Found>();
const agents = vi.fn<() => Found>();

vi.mock('@/hooks/api/useChat', () => ({ useChat: () => found(chat()) }));
vi.mock('@/hooks/api/useAgents', () => ({ useAgents: () => found(agents()) }));
vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
  }),
}));

function Here() {
  const location: Location<unknown> = useLocation();
  const { pathname, search, state } = location;

  return (
    <p>
      {pathname}
      {search} {JSON.stringify(state)}
    </p>
  );
}

const open = () =>
  render(
    <MemoryRouter
      initialEntries={[
        { pathname: '/w/acme/team/team_1/agent/chat_1', state: { from: 1 } },
      ]}
    >
      <Routes>
        <Route
          path="/w/:slug/team/:teamId/agent/:chatId"
          element={<AgentChat />}
        />
        <Route path="*" element={<Here />} />
      </Routes>
    </MemoryRouter>,
  );

const chatOf = (scope: string, agentId: string | null = 'milo') => ({
  data: { id: 'chat_1', scope, agentId },
});

beforeEach(() => {
  refetch.mockReset();
  chat.mockReturnValue(chatOf('private'));
  agents.mockReturnValue({
    data: [
      { id: 'nova', teamId: 'team_2' },
      { id: 'juno', teamId: 'team_1' },
      { id: 'milo', teamId: 'team_1' },
    ],
  });
});

describe('The address of a chat', () => {
  it.each([
    ['private chat', chatOf('private'), 'agents/milo/chats/chat_1'],
    ['thread', chatOf('thread'), 'agents/milo?thread=chat_1'],
    ['team chat', chatOf('main'), 'agents/milo'],
    [
      'chat without an agent',
      chatOf('private', null),
      'agents/juno/chats/chat_1',
    ],
  ])(
    'leads to a %s at its agent, with what the link brought along',
    (_what, opened, to) => {
      chat.mockReturnValue(opened);

      open();

      expect(
        screen.getByText(`/w/acme/team/team_1/${to} {"from":1}`),
      ).toBeInTheDocument();
    },
  );

  it('leads to creating an agent when neither the chat nor the team has one', () => {
    chat.mockReturnValue(chatOf('private', null));
    agents.mockReturnValue({ data: [] });

    open();

    expect(
      screen.getByText('/w/acme/team/team_1/agent {"from":1}'),
    ).toBeInTheDocument();
  });

  it.each([
    ['the chat', () => chat.mockReturnValue({})],
    ['the agents', () => agents.mockReturnValue({})],
  ])('waits for %s', (_what, wait) => {
    wait();

    open();

    expect(
      screen.getByRole('status', { name: 'Loading chat' }),
    ).toBeInTheDocument();
  });

  it('says there is no such chat, and leads back to the team', () => {
    chat.mockReturnValue({ error: { statusCode: 404 } });

    open();

    expect(
      screen.getByRole('heading', { name: 'Chat not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the team' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1',
    );
  });

  it.each([
    ['the chat', chat],
    ['the agents', agents],
  ])('offers to try again when %s could not load', async (_what, query) => {
    query.mockReturnValue({ error: { statusCode: 500 } });

    open();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load the chat.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
