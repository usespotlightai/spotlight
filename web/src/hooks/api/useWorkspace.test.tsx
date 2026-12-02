import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useWorkspace } from '@/hooks/api/useWorkspace';
import { getWorkspace } from '@/lib/api';
import { ServerUnreachable } from '@/lib/server-outage';
import { partial } from '@/test/partial';

vi.mock('@/lib/api', () => ({ getWorkspace: vi.fn() }));

type Answer = Awaited<ReturnType<typeof getWorkspace>>;

const read = vi.mocked(getWorkspace);

const answered = (status: number, data?: unknown): Answer =>
  partial<Answer>({
    data: partial<Answer['data']>(data ?? undefined),
    response: new Response(null, { status }),
  });

let client = new QueryClient();

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

describe('useWorkspace when the server is unreachable (QA R5-37)', () => {
  beforeEach(() => {
    client = new QueryClient();
    read.mockReset();
  });

  it('keeps trying on a gateway error instead of failing', async () => {
    read.mockResolvedValue(answered(503));

    const { result } = renderHook(() => useWorkspace('acme'), { wrapper });

    await waitFor(() =>
      expect(result.current.failureReason).toBeInstanceOf(ServerUnreachable),
    );
    expect(result.current.isPending).toBe(true);
    expect(result.current.isError).toBe(false);
  });

  it('reads a missing workspace as none', async () => {
    read.mockResolvedValue(answered(404));

    const { result } = renderHook(() => useWorkspace('acme'), { wrapper });

    await waitFor(() => expect(result.current.data).toBeNull());
  });

  it('fails at once on other errors', async () => {
    read.mockResolvedValue(answered(500));

    const { result } = renderHook(() => useWorkspace('acme'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).not.toBeInstanceOf(ServerUnreachable);
  });
});
