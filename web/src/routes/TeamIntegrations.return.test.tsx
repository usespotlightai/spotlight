import { dehydrate, QueryClient } from '@tanstack/react-query';
import {
  PersistQueryClientProvider,
  type Persister,
} from '@tanstack/react-query-persist-client';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, it, vi } from 'vitest';

import { STALE_MS } from '@/lib/live';
import { TeamIntegrations } from '@/routes/TeamIntegrations';

const linear = (connectionStatus: string, actsAs: string) => ({
  integration: 'linear',
  name: 'Linear',
  logo: null,
  path: 'integrations/linear.tf',
  connectionStatus,
  connectionProblem: null,
  actsAs,
  linkedAccount: null,
  newHosts: [],
  spec: null,
});

const answers = (status: string, actsAs: string, mine: unknown[] = []) => ({
  configuration: { integrations: [linear(status, actsAs)] },
  connections: { mine, people: null },
});

const mine = {
  integration: 'linear',
  linkedAccount: null,
  connectedAt: '2026-12-23T08:00:00.000Z',
  newHosts: [],
  tools: [],
};

const now = vi.fn<() => ReturnType<typeof answers>>();

vi.mock('@/lib/api', async (original) => ({
  ...(await original<object>()),
  readConfiguration: () => Promise.resolve({ data: now().configuration }),
  readSlackConnection: () =>
    Promise.resolve({
      data: {
        available: false,
        status: 'not-connected',
        account: null,
        agents: [],
      },
    }),
  listBuiltInIntegrations: () => Promise.resolve({ data: [] }),
  listTeamAgents: () => Promise.resolve({ data: [] }),
  listIntegrationConnections: () =>
    Promise.resolve({ data: now().connections }),
}));

vi.mock('@/hooks/api/useGitHub', () => ({
  useGitHub: () => ({ data: undefined, isPending: false, errorUpdateCount: 0 }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { id: 'ws_1', role: 'owner' } }),
}));

// What the app saved just before it left for the account's sign-in page.
const persisterOf = (before: ReturnType<typeof answers>): Persister => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(['configuration', 'team_1'], before.configuration);
  queryClient.setQueryData(['connections', 'team_1'], before.connections);
  return {
    persistClient: async () => {},
    removeClient: async () => {},
    restoreClient: async () => ({
      timestamp: Date.now(),
      buster: '',
      clientState: dehydrate(queryClient),
    }),
  };
};

it.each([
  {
    account: 'team account',
    before: answers('disconnected', 'team'),
    after: answers('connected', 'team'),
  },
  {
    account: 'your account',
    before: answers('connected', 'requester'),
    after: answers('connected', 'requester', [mine]),
  },
])(
  'shows $account as connected on the return from its sign-in page',
  async ({ account, before, after }) => {
    now.mockReturnValue(after);
    render(
      <PersistQueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { staleTime: STALE_MS } },
          })
        }
        persistOptions={{ persister: persisterOf(before) }}
      >
        <MemoryRouter initialEntries={['/w/acme/team/team_1?connected=linear']}>
          <Routes>
            <Route
              path="/w/:slug/team/:teamId"
              element={<TeamIntegrations />}
            />
          </Routes>
        </MemoryRouter>
      </PersistQueryClientProvider>,
    );

    expect(await screen.findByText('Linear')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', {
          name: new RegExp(`Connect ${account}`),
        }),
      ).not.toBeInTheDocument(),
    );
  },
);
