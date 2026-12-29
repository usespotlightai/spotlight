import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

import { useInvite } from '@/hooks/api/useInvite';

const readInvite = vi.hoisted(() => vi.fn<() => Promise<unknown>>());

vi.mock('@/lib/api', () => ({ readInvite }));

it('reads the invitation again for another account, and never shows the answer of the first', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  readInvite
    .mockResolvedValueOnce({ data: { viewerIsInvitee: false } })
    .mockResolvedValueOnce({ data: { viewerIsInvitee: true } });

  const { result, rerender } = renderHook(
    ({ viewer }) => useInvite('link', viewer),
    { wrapper, initialProps: { viewer: 'user_grace' } },
  );
  await waitFor(() =>
    expect(result.current.data).toEqual({ viewerIsInvitee: false }),
  );

  rerender({ viewer: 'user_ada' });

  expect(result.current.data).toBeUndefined();
  await waitFor(() =>
    expect(result.current.data).toEqual({ viewerIsInvitee: true }),
  );
});
