import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSession } from '@/hooks/api/useSession';
import { authClient } from '@/lib/authClient';
import { ServerUnreachable } from '@/lib/server-outage';

vi.mock('@/lib/authClient', () => ({
  authClient: { getSession: vi.fn() },
}));

const read = vi.mocked(authClient.getSession);

let client = new QueryClient();

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

const sessionOf = async () => {
  const { result } = renderHook(() => useSession(), { wrapper });

  await waitFor(() => expect(result.current.isPending).toBe(false));

  return result.current;
};

describe('useSession', () => {
  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    read.mockReset();
  });

  it('keeps the person and leaves the session token out of the cache', async () => {
    read.mockResolvedValue({
      data: {
        user: {
          id: 'user_1',
          name: 'Sam Rivera',
          email: 'sam@example.com',
          image: null,
          emailVerified: true,
        },
        session: { id: 'session_1', token: 'secret', userId: 'user_1' },
      },
      error: null,
    });

    expect((await sessionOf()).data).toEqual({
      user: {
        id: 'user_1',
        name: 'Sam Rivera',
        email: 'sam@example.com',
        image: null,
      },
    });
  });

  it('reads nobody when signed out', async () => {
    read.mockResolvedValue({ data: null, error: null });

    expect((await sessionOf()).data).toBeNull();
  });

  it('reads nobody when the API refuses the session', async () => {
    read.mockResolvedValue({
      data: null,
      error: { message: 'Unauthorized', status: 401 },
    });

    expect((await sessionOf()).data).toBeNull();
  });

  it('fails when the session cannot be read', async () => {
    read.mockResolvedValue({
      data: null,
      error: { message: 'denied', status: 403 },
    });

    const { result } = renderHook(() => useSession(), { wrapper });

    await waitFor(() => expect(result.current.error?.message).toBe('denied'), {
      timeout: 3000,
    });
  });

  it.each([500, 501, 505])(
    'fails, not waiting for the server, on a %i from the API',
    async (status) => {
      read.mockResolvedValue({
        data: null,
        error: { message: 'Internal Server Error', status },
      });

      const { result } = renderHook(() => useSession(), { wrapper });

      await waitFor(
        () =>
          expect(result.current.error?.message).toBe('Internal Server Error'),
        { timeout: 3000 },
      );
      expect(result.current.error).not.toBeInstanceOf(ServerUnreachable);
      expect(result.current.data).toBeUndefined();
    },
  );

  it.each([
    ['a timeout', { data: null, error: { status: 408 } }],
    ['a rate limit', { data: null, error: { status: 429 } }],
    ['a bad gateway', { data: null, error: { status: 502 } }],
    ['a gateway error', { data: null, error: { status: 503 } }],
    ['a gateway timeout', { data: null, error: { status: 504 } }],
    ['a page in the API’s place', { data: '<!doctype html>', error: null }],
  ])('keeps trying, signed-in state unknown, on %s', async (_, answer) => {
    read.mockResolvedValue(answer);

    const { result } = renderHook(() => useSession(), { wrapper });

    await waitFor(() =>
      expect(result.current.failureReason).toBeInstanceOf(ServerUnreachable),
    );
    expect(result.current.isPending).toBe(true);
    expect(result.current.data).toBeUndefined();
  });
});
