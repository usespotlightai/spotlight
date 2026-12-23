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

const linear = (connectionStatus: string) => ({
  integration: 'linear',
  name: 'Linear',
  logo: null,
  path: 'integrations/linear.tf',
  connectionStatus,
  connectionProblem: null,
  actsAs: 'team',
  linkedAccount: null,
  spec: null,
});

const configuration = (status: string) => ({ integrations: [linear(status)] });
const connections = { mine: [], people: null };

vi.mock('@/lib/api', async (original) => ({
  ...(await original<object>()),
  readConfiguration: () =>
    Promise.resolve({ data: configuration('connected') }),
  listIntegrationConnections: () => Promise.resolve({ data: connections }),
}));

vi.mock('@/hooks/api/useGitHub', () => ({
  useGitHub: () => ({ data: undefined, isPending: false, errorUpdateCount: 0 }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { id: 'ws_1', role: 'owner' } }),
}));

// What the app saved just before it left for the account's sign-in page.
const saved = () => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(
    ['configuration', 'team_1'],
    configuration('disconnected'),
  );
  queryClient.setQueryData(['connections', 'team_1'], connections);
  return dehydrate(queryClient);
};

const persister: Persister = {
  persistClient: async () => {},
  removeClient: async () => {},
  restoreClient: async () => ({
    timestamp: Date.now(),
    buster: '',
    clientState: saved(),
  }),
};

it('shows an account as connected on the return from its sign-in page', async () => {
  render(
    <PersistQueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { staleTime: STALE_MS } },
        })
      }
      persistOptions={{ persister }}
    >
      <MemoryRouter initialEntries={['/w/acme/team/team_1?connected=linear']}>
        <Routes>
          <Route path="/w/:slug/team/:teamId" element={<TeamIntegrations />} />
        </Routes>
      </MemoryRouter>
    </PersistQueryClientProvider>,
  );

  expect(await screen.findByText('Linear')).toBeInTheDocument();
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: /Connect team account/ }),
    ).not.toBeInTheDocument(),
  );
});
