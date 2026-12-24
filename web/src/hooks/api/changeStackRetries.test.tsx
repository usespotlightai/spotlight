import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { http } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { useRunChangeStacks } from '@/hooks/api/useRunChangeStacks';
import { useTaskChangeStacks } from '@/hooks/api/useTaskChangeStacks';
import { problem } from '@/mocks/http';
import { serveMockApi } from '@/mocks/testing';

const server = serveMockApi();

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })}
  >
    {children}
  </QueryClientProvider>
);

const requestsFor = (path: string, status: number) => {
  const sent = { count: 0 };
  server.use(
    http.get(`*/api${path}`, () => {
      sent.count += 1;
      return problem(status, 'The change stacks could not be read.');
    }),
  );
  return sent;
};

describe.each([
  {
    what: 'a run',
    path: '/teams/team_1/runs/run_1/change-stacks',
    use: () => useRunChangeStacks('team_1', 'run_1'),
  },
  {
    what: 'a task',
    path: '/teams/team_1/tasks/task_1/change-stacks',
    use: () => useTaskChangeStacks('team_1', 'task_1'),
  },
])('the change stacks of $what', ({ path, use }) => {
  it('asks once more after a server error, as other pages do', async () => {
    const sent = requestsFor(path, 500);
    const { result } = renderHook(use, { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(sent.count).toBe(2);
  });

  it('does not ask again when there are none', async () => {
    const sent = requestsFor(path, 404);
    const { result } = renderHook(use, { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(sent.count).toBe(1);
  });
});
