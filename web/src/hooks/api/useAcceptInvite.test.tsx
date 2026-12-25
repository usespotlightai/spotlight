import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

import { useAcceptInvite } from '@/hooks/api/useAcceptInvite';
import { inviteKeys } from '@/hooks/api/useWorkspaceInvites';

const REFUSAL =
  'This invitation no longer works. Ask an admin of the workspace to send a new one.';

vi.mock('@/lib/api', () => ({
  acceptInvite: async () => ({ error: { message: REFUSAL } }),
}));

it('reads the invitation again once it was refused, so the page shows what it is now', async () => {
  const client = new QueryClient();
  const invalidated = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useAcceptInvite('link'), { wrapper });

  act(() => result.current.mutate());

  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(result.current.error?.message).toBe(REFUSAL);
  expect(invalidated).toHaveBeenCalledWith({
    queryKey: inviteKeys.byToken('link'),
  });
});
