import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useDecideDevice } from '@/hooks/api/useDecideDevice';
import { deviceKeys } from '@/hooks/api/useDeviceCode';

const approve = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('@/lib/authClient', () => ({
  authClient: {
    device: {
      approve: (input: unknown) => approve(input),
      deny: vi.fn(),
    },
  },
}));

const deciding = () => {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  client.setQueryData(deviceKeys.byUserCode('WDJBMJHT'), 'pending');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return {
    client,
    result: renderHook(() => useDecideDevice('WDJBMJHT'), { wrapper }).result,
  };
};

describe('useDecideDevice', () => {
  beforeEach(() => {
    approve.mockReset();
  });

  it('shows the code as approved once it is approved', async () => {
    approve.mockResolvedValue({ error: null });
    const { client, result } = deciding();

    act(() => result.current.mutate('approve'));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(deviceKeys.byUserCode('WDJBMJHT'))).toBe(
      'approved',
    );
  });

  it('shows a code that expired while it was open as one that does not work', async () => {
    approve.mockResolvedValue({ error: { status: 400 } });
    const { client, result } = deciding();

    act(() => result.current.mutate('approve'));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(deviceKeys.byUserCode('WDJBMJHT'))).toBeNull();
  });

  it('keeps the code open and says why when another account opened it', async () => {
    approve.mockResolvedValue({ error: { status: 403 } });
    const { client, result } = deciding();

    act(() => result.current.mutate('approve'));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toMatch(
      /Another account opened this code/,
    );
    expect(client.getQueryData(deviceKeys.byUserCode('WDJBMJHT'))).toBe(
      'pending',
    );
  });
});
