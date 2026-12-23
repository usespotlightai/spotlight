import {
  dehydrate,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

import { useIntegrationConnections } from '@/hooks/api/useIntegrationConnections';
import { persistOptions } from '@/lib/query-cache';

const listIntegrationConnections = vi.fn();

vi.mock('@/lib/api', () => ({
  listIntegrationConnections: (options: unknown): unknown =>
    listIntegrationConnections(options),
}));

it('does not save the connections, so a new one shows after the return from its sign-in page', async () => {
  listIntegrationConnections.mockResolvedValue({ data: { connections: [] } });
  const queryClient = new QueryClient();
  const { result } = renderHook(() => useIntegrationConnections('team_1'), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });

  await waitFor(() => expect(result.current.isSuccess).toBe(true));

  const saved = dehydrate(
    queryClient,
    persistOptions('api').dehydrateOptions,
  ).queries;
  expect(saved).toEqual([]);
});
