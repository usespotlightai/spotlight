import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useGenerateStackAgain } from '@/hooks/api/useGenerateStackAgain';
import { changeStackKeys } from '@/hooks/api/useRunChangeStacks';
import { useTaskChangeStacks } from '@/hooks/api/useTaskChangeStacks';
import { generateChangeStackAgain, listTaskChangeStacks } from '@/lib/api';
import type { ChangeStack, ChangeStacks } from '@/lib/change-stack';
import { INVITATIONS } from '@/test/fixtures/change-stack';
import { partial } from '@/test/partial';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  generateChangeStackAgain: vi.fn(),
  listTaskChangeStacks: vi.fn(),
}));

const FAILED: ChangeStack = {
  ...INVITATIONS,
  state: 'failed',
  cohorts: [],
  canGenerateAgain: true,
};

const GENERATING: ChangeStack = {
  ...FAILED,
  state: 'generating',
  canGenerateAgain: false,
};

const listing = (stack: ChangeStack) =>
  vi.mocked(listTaskChangeStacks).mockResolvedValue(
    partial<Awaited<ReturnType<typeof listTaskChangeStacks>>>({
      data: { stacks: [stack] },
    }),
  );

// A read that never ends.
const silent = () => new Promise<never>(() => {});

const renderPage = async () => {
  const client = new QueryClient();
  const { result } = renderHook(
    () => ({
      stacks: useTaskChangeStacks('team_1', 'task_1'),
      generating: useGenerateStackAgain(),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(result.current.stacks.data).toBeDefined());
  client.setQueryData(changeStackKeys.forRun('run_1'), { stacks: [FAILED] });

  return {
    client,
    state: () => result.current.stacks.data?.stacks[0]?.state,
    click: () =>
      act(async () => {
        result.current.generating.mutate({
          teamId: 'team_1',
          stackId: FAILED.id,
        });
      }),
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  listing(FAILED);
});

describe('useGenerateStackAgain', () => {
  it('shows that the stack generates at once, on the page of the task and of the run', async () => {
    vi.mocked(generateChangeStackAgain).mockResolvedValue(
      partial<Awaited<ReturnType<typeof generateChangeStackAgain>>>({
        data: GENERATING,
      }),
    );
    const { client, state, click } = await renderPage();
    // It is read again too, and does not wait for that.
    vi.mocked(listTaskChangeStacks).mockImplementation(silent);

    await click();

    await waitFor(() => expect(state()).toBe('generating'));
    expect(client.getQueryData(changeStackKeys.forRun('run_1'))).toEqual({
      stacks: [GENERATING],
    });
  });

  it('goes on showing that when a read from before the click arrives after it', async () => {
    vi.mocked(generateChangeStackAgain).mockResolvedValue(
      partial<Awaited<ReturnType<typeof generateChangeStackAgain>>>({
        data: GENERATING,
      }),
    );
    const { client, state, click } = await renderPage();
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const read = client
      .query({
        queryKey: changeStackKeys.forTask('task_1'),
        // Only the first read is from before the click.
        queryFn: vi
          .fn<() => Promise<ChangeStacks>>()
          .mockResolvedValue({ stacks: [GENERATING] })
          .mockImplementationOnce(async () => {
            await arrived;
            return { stacks: [FAILED] };
          }),
      })
      .catch(() => {});

    await click();
    await waitFor(() => expect(state()).toBe('generating'));
    await act(async () => {
      arrive();
      await read;
    });

    expect(client.isFetching()).toBe(0);
    expect(client.getQueryData(changeStackKeys.forTask('task_1'))).toEqual({
      stacks: [GENERATING],
    });
    expect(state()).toBe('generating');
  });

  it('gives a page its first answer when the click came while it still waited for that', async () => {
    vi.mocked(generateChangeStackAgain).mockResolvedValue(
      partial<Awaited<ReturnType<typeof generateChangeStackAgain>>>({
        data: GENERATING,
      }),
    );
    const { client, click } = await renderPage();
    vi.mocked(listTaskChangeStacks).mockImplementationOnce(silent);
    const { result } = renderHook(
      () => useTaskChangeStacks('team_1', 'task_2'),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    await waitFor(() => expect(listTaskChangeStacks).toHaveBeenCalledTimes(2));
    expect(result.current.data).toBeUndefined();
    listing(GENERATING);

    await click();

    await waitFor(() =>
      expect(result.current.data?.stacks).toEqual([GENERATING]),
    );
  });

  it('reads the stacks again when it is refused, as somebody else may have been first', async () => {
    vi.mocked(generateChangeStackAgain).mockRejectedValue({ statusCode: 409 });
    const { state, click } = await renderPage();
    listing(GENERATING);

    await click();

    await waitFor(() => expect(state()).toBe('generating'));
  });
});
