import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useBoardPullRequests } from '@/hooks/api/useTaskPullRequests';
import type { BoardPullRequestResponseDto } from '@/lib/api';

const listBoardPullRequests = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('@/lib/api', () => ({
  listBoardPullRequests: (options: unknown) => listBoardPullRequests(options),
}));

const PULL_433 = 'https://github.com/acme/api/pull/433';
const PULL_91 = 'https://github.com/acme/web/pull/91';
const PULL_435 = 'https://github.com/acme/api/pull/435';

const boardPullRequest = (
  taskId: string,
  url: string,
): BoardPullRequestResponseDto => ({
  taskId,
  url,
  state: 'open',
  title: 'Drain the stuck retry queues',
  author: null,
  authorImage: null,
  additions: null,
  deletions: null,
  changedFiles: null,
  updatedAt: null,
  checks: null,
});

const rendering = (tasks: { pullRequests: string[] }[]) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return renderHook(({ board }) => useBoardPullRequests('team_1', board), {
    wrapper,
    initialProps: { board: tasks },
  });
};

describe('useBoardPullRequests', () => {
  beforeEach(() => {
    listBoardPullRequests.mockReset();
  });

  it('gives each task its pull requests from one request for the board', async () => {
    listBoardPullRequests.mockResolvedValue({
      data: [
        boardPullRequest('task_1', PULL_433),
        boardPullRequest('task_1', PULL_91),
        boardPullRequest('task_2', PULL_435),
      ],
    });

    const { result } = rendering([
      { pullRequests: [PULL_433, PULL_91] },
      { pullRequests: [PULL_435] },
    ]);

    await waitFor(() => expect(result.current.size).toBe(2));
    expect(result.current.get('task_1')?.map((each) => each.url)).toEqual([
      PULL_433,
      PULL_91,
    ]);
    expect(listBoardPullRequests).toHaveBeenCalledTimes(1);
  });

  it('asks again as soon as a task on the board gains a pull request', async () => {
    listBoardPullRequests.mockResolvedValue({
      data: [boardPullRequest('task_1', PULL_433)],
    });
    const { result, rerender } = rendering([{ pullRequests: [PULL_433] }]);
    await waitFor(() => expect(result.current.size).toBe(1));

    listBoardPullRequests.mockResolvedValue({
      data: [
        boardPullRequest('task_1', PULL_433),
        boardPullRequest('task_2', PULL_435),
      ],
    });
    rerender({
      board: [{ pullRequests: [PULL_433] }, { pullRequests: [PULL_435] }],
    });

    await waitFor(() => expect(result.current.get('task_2')).toHaveLength(1));
    expect(listBoardPullRequests).toHaveBeenCalledTimes(2);
  });

  it('asks nothing while no task on the board has a pull request', () => {
    const { result } = rendering([{ pullRequests: [] }]);

    expect(result.current.size).toBe(0);
    expect(listBoardPullRequests).not.toHaveBeenCalled();
  });
});
