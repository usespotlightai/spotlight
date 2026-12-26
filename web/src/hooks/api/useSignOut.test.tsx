import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSignOut } from '@/hooks/api/useSignOut';

const writes = vi.hoisted(() => ({
  flush: vi.fn<() => Promise<readonly { readonly id: string }[]>>(),
  forget: vi.fn<() => Promise<void>>(),
}));
const inboxWrites = vi.hoisted(() => ({
  flush: vi.fn<() => Promise<readonly unknown[]>>(),
  forget: vi.fn<() => Promise<void>>(),
}));
const signOut = vi.hoisted(() =>
  vi.fn<() => Promise<{ readonly error: null }>>(),
);

const forgetFiles = vi.hoisted(() =>
  vi.fn<(owner: string | null) => Promise<void>>(async () => {}),
);

vi.mock('@/lib/saved-inbox-writes', () => ({
  savedInboxWrites: () => inboxWrites,
}));
vi.mock('@/lib/saved-task-writes', () => ({ savedTaskWrites: () => writes }));
vi.mock('@/lib/authClient', () => ({ authClient: { signOut } }));
vi.mock('@/lib/notifications', () => ({
  currentPushSubscription: async () => null,
}));
vi.mock('@/lib/query-cache', () => ({
  forgetQueryCache: async () => {},
  queryCacheOwner: () => 'ada',
}));
vi.mock('@/lib/device-files', () => ({ forgetDeviceFilesOf: forgetFiles }));

const signedIn = () => {
  const client = new QueryClient();

  return renderHook(() => useSignOut(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  }).result;
};

beforeEach(() => {
  forgetFiles.mockClear();
  signOut.mockReset().mockResolvedValue({ error: null });
  writes.forget.mockReset().mockResolvedValue();
  inboxWrites.flush.mockReset().mockResolvedValue([]);
  inboxWrites.forget.mockReset().mockResolvedValue();
});

describe('useSignOut', () => {
  it('sends what waits, then logs out', async () => {
    writes.flush.mockResolvedValue([]);
    const hook = signedIn();

    await act(() => hook.current.mutateAsync());

    expect(signOut).toHaveBeenCalledOnce();
    expect(writes.forget).toHaveBeenCalledOnce();
  });

  it('stays logged in for a message that cannot be sent, and not for a read mark', async () => {
    writes.flush.mockResolvedValue([]);
    inboxWrites.flush.mockResolvedValue([
      { id: 'read_1', kind: 'read' },
      { id: 'message_1', kind: 'chat-message' },
    ]);
    const hook = signedIn();

    await act(() =>
      expect(hook.current.mutateAsync()).rejects.toThrow(
        '1 change not sent yet. Log out again to discard it.',
      ),
    );

    inboxWrites.flush.mockResolvedValue([{ id: 'read_1', kind: 'read' }]);
    await act(() => hook.current.mutateAsync());
    expect(inboxWrites.forget).toHaveBeenCalledOnce();
  });

  it('stays logged in when a change cannot be sent, and discards it the second time', async () => {
    writes.flush.mockResolvedValue([{ id: 'write_1' }]);
    const hook = signedIn();

    await act(() =>
      expect(hook.current.mutateAsync()).rejects.toThrow(
        '1 change not sent yet. Log out again to discard it.',
      ),
    );
    expect(signOut).not.toHaveBeenCalled();
    expect(forgetFiles).not.toHaveBeenCalled();

    await act(() => hook.current.mutateAsync());
    expect(writes.forget).toHaveBeenCalledOnce();
    expect(forgetFiles).toHaveBeenCalledWith('ada');
  });
});
