import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useChooseDefaultAgent } from '@/hooks/api/useChooseDefaultAgent';
import { lineKeys } from '@/hooks/api/useLines';
import type { LineResponseDto } from '@/lib/api';
import { partial } from '@/test/partial';

const chooseDefaultAgent = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', () => ({ chooseDefaultAgent }));

const KEY = lineKeys.forTeam('team_1');

describe('useChooseDefaultAgent', () => {
  it('takes back only the choice that failed, and reads the lines again', async () => {
    const client = new QueryClient();
    client.setQueryData(KEY, [
      partial<LineResponseDto>({ id: 'line_a', defaultAgent: null }),
      partial<LineResponseDto>({ id: 'line_b', defaultAgent: null }),
    ]);
    let fail = (_error: Error): void => undefined;
    const failing = new Promise<never>((_resolve, reject) => {
      fail = reject;
    });
    chooseDefaultAgent.mockImplementation(
      async ({ path }: { path: { lineId: string } }) =>
        path.lineId === 'line_a' ? failing : { response: undefined },
    );
    const { result } = renderHook(() => useChooseDefaultAgent('team_1'), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    const agents = () =>
      client
        .getQueryData<LineResponseDto[]>(KEY)
        ?.map((line) => line.defaultAgent);

    act(() => result.current.mutate({ lineId: 'line_a', agent: 'juno' }));
    await waitFor(() => expect(agents()).toEqual(['juno', null]));
    act(() => result.current.mutate({ lineId: 'line_b', agent: 'milo' }));
    await waitFor(() => expect(agents()).toEqual(['juno', 'milo']));

    fail(new Error('changed meanwhile'));

    await waitFor(() => expect(agents()).toEqual([null, 'milo']));
    expect(client.getQueryState(KEY)?.isInvalidated).toBe(true);
  });
});
