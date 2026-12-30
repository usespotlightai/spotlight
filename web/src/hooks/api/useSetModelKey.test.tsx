import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { onboardingKeys } from '@/hooks/api/useOnboarding';
import { useSetModelKey } from '@/hooks/api/useSetModelKey';
import { secretKeys } from '@/hooks/api/useWorkspaceSecrets';

const setWorkspaceModelKey = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('@/lib/api', () => ({
  setWorkspaceModelKey: (options: unknown) => setWorkspaceModelKey(options),
}));

const setting = () => {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const invalidated = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return {
    ...renderHook(() => useSetModelKey('acme'), { wrapper }),
    client,
    invalidated,
  };
};

describe('useSetModelKey', () => {
  beforeEach(() => {
    setWorkspaceModelKey.mockReset();
  });

  it('sends the key, then reads the setup steps and the secrets anew', async () => {
    setWorkspaceModelKey.mockResolvedValue({});
    const { result, invalidated } = setting();

    act(() => result.current.mutate('sk-proj-not-a-real-key'));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(setWorkspaceModelKey).toHaveBeenCalledWith({
      path: { slug: 'acme' },
      body: { key: 'sk-proj-not-a-real-key' },
      throwOnError: true,
    });
    expect(invalidated).toHaveBeenCalledWith({ queryKey: onboardingKeys.all });
    expect(invalidated).toHaveBeenCalledWith({
      queryKey: secretKeys.forWorkspace('acme'),
    });
  });

  it('keeps no key in the cache once the form is gone', async () => {
    setWorkspaceModelKey.mockRejectedValue(new Error('refused'));
    const { result, client, unmount } = setting();

    act(() => result.current.mutate('sk-proj-not-a-real-key'));
    await waitFor(() => expect(result.current.isError).toBe(true));
    unmount();

    await waitFor(() =>
      expect(client.getMutationCache().getAll()).toHaveLength(0),
    );
  });
});
