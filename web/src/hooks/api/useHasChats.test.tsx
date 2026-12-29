import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useHasChats } from '@/hooks/api/useHasChats';

const listed = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>());

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  listChats: listed,
}));

const asking = (enabled?: boolean) => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return renderHook(() => useHasChats('team_1', enabled), { wrapper }).result;
};

beforeEach(() => listed.mockReset());

describe('useHasChats', () => {
  it.each([
    [[], false],
    [[{ id: 'chat_1' }], true],
  ])('tells from one chat whether there is any', async (items, any) => {
    listed.mockResolvedValue({ data: { items } });
    const result = asking();

    await waitFor(() => expect(result.current.data).toBe(any));
    expect(listed).toHaveBeenCalledWith(
      expect.objectContaining({
        path: { teamId: 'team_1' },
        query: { limit: 1 },
      }),
    );
  });

  it('asks nothing while it is turned off', () => {
    asking(false);

    expect(listed).not.toHaveBeenCalled();
  });
});
