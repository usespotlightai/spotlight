import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAcceptMemory } from '@/hooks/api/useAcceptMemory';
import { useMemoryReview } from '@/hooks/api/useMemoryReview';
import { useRejectMemory } from '@/hooks/api/useRejectMemory';
import { seedMemoryReviews } from '@/mocks/world/inbox-memories';

const OF = { teamId: 'team_1', taskId: 'task_retries', runId: 'run_retries_2' };
const MEMORY = 'memory_redeploy_check';

let mayDecide = true;
const refuses = async () => {
  // They were taken off the team since the page read the memories.
  mayDecide = false;
  throw new Error('403');
};

const reviewOf = (taskId: string) => {
  const review = seedMemoryReviews()[OF.runId];

  return {
    ...review,
    taskId,
    memories: review.memories.map((each) => ({
      ...each,
      body: `Learned on ${taskId}.`,
    })),
    mayDecide,
  };
};

const decided = async (taskId: string, state: 'accepted' | 'closed') => {
  const review = reviewOf(taskId);

  return {
    data: {
      ...review,
      memories: review.memories.map((each) => ({ ...each, state })),
    },
  };
};

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  readMemoryReview: async ({ path }: { path: { taskId: string } }) => ({
    data: reviewOf(path.taskId),
  }),
  acceptMemory: ({ path }: { path: { taskId: string } }) =>
    path.taskId === OF.taskId ? refuses() : decided(path.taskId, 'accepted'),
  rejectMemory: ({ path }: { path: { taskId: string } }) =>
    path.taskId === OF.taskId ? refuses() : decided(path.taskId, 'closed'),
}));

const deciding = (useDecision: typeof useAcceptMemory) => {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return renderHook(
    () => ({ review: useMemoryReview(OF).data, decision: useDecision() }),
    { wrapper },
  ).result;
};

describe('a decision on a memory that the server refuses', () => {
  beforeEach(() => {
    mayDecide = true;
  });

  it.each([
    ['accepting', useAcceptMemory],
    ['dismissing', useRejectMemory],
  ])(
    'reads the memories again after %s, so the page says who can and shows it undecided',
    async (_name, useDecision) => {
      const page = deciding(useDecision);
      await waitFor(() => expect(page.current.review?.mayDecide).toBe(true));

      act(() =>
        page.current.decision.mutate({ slug: 'acme', ...OF, memoryId: MEMORY }),
      );

      await waitFor(() => expect(page.current.review?.mayDecide).toBe(false));
      expect(page.current.decision.isError).toBe(true);
      expect(
        page.current.review?.memories.find((each) => each.id === MEMORY)?.state,
      ).toBe('proposed');
    },
  );
});

describe('one run that proposed on two tasks', () => {
  const ONE = { ...OF, taskId: 'task_one' };
  const OTHER = { ...OF, taskId: 'task_other' };
  const isIt = ({ id }: { id: string }) => id === MEMORY;

  beforeEach(() => {
    mayDecide = true;
  });

  it.each([
    ['accepting', useAcceptMemory, 'accepted'],
    ['dismissing', useRejectMemory, 'closed'],
  ])(
    'keeps the memories of each task apart, also after %s one',
    async (_name, useDecision, state) => {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const page = renderHook(
        () => ({
          one: useMemoryReview(ONE).data?.memories.find(isIt),
          other: useMemoryReview(OTHER).data?.memories.find(isIt),
          decision: useDecision(),
        }),
        {
          wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>
              {children}
            </QueryClientProvider>
          ),
        },
      ).result;

      await waitFor(() => {
        expect(page.current.one?.body).toBe('Learned on task_one.');
        expect(page.current.other?.body).toBe('Learned on task_other.');
      });

      act(() =>
        page.current.decision.mutate({
          slug: 'acme',
          ...ONE,
          memoryId: MEMORY,
        }),
      );

      await waitFor(() => expect(page.current.one?.state).toBe(state));
      expect(page.current.other).toMatchObject({
        body: 'Learned on task_other.',
        state: 'proposed',
      });
    },
  );
});
