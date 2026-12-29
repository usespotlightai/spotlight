import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { taskKeys } from '@/hooks/api/taskQueries';
import { useAcceptTaskProposal } from '@/hooks/api/useAcceptTaskProposal';
import { useDismissTaskProposal } from '@/hooks/api/useDismissTaskProposal';
import { inboxKeys } from '@/hooks/api/useInbox';
import { useRestoreTaskProposal } from '@/hooks/api/useRestoreTaskProposal';
import { taskProposalKeys } from '@/hooks/api/useTaskProposals';
import type { Proposal } from '@/lib/chat';
import type { TaskProposal } from '@/lib/task-proposal';

const called = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('@/lib/api', () => ({
  acceptTaskProposal: (options: unknown) => called('accept', options),
  dismissTaskProposal: (options: unknown) => called('dismiss', options),
  restoreTaskProposal: (options: unknown) => called('restore', options),
}));

const entry = (number: number, state: Proposal['state']): TaskProposal => ({
  number,
  runId: 'run_1',
  proposedAt: '2026-11-28T10:00:00.000Z',
  attachments: [],
  proposal: {
    lineId: 'line_1',
    lineName: 'Delivery',
    stationId: 'station_1',
    stationName: 'Implementation',
    stationColor: null,
    stationPosition: 2,
    stationCount: 5,
    title: `Task ${number}`,
    description: null,
    state,
    taskId: null,
    blockedBy: [],
    blockedByTasks: [],
    replacedBy: null,
    dismissedBecause: null,
  },
});

const KEY = taskProposalKeys.forTask('task_1');
const ABOUT = { teamId: 'team_1', taskId: 'task_1', number: 2 };

const deciding = <Result,>(hook: () => Result) => {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  client.setQueryData(KEY, [entry(1, 'open'), entry(2, 'open')]);
  const invalidated = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return {
    client,
    invalidated,
    result: renderHook(hook, { wrapper }).result,
  };
};

const statesIn = (client: QueryClient) =>
  client.getQueryData<TaskProposal[]>(KEY)?.map((each) => each.proposal.state);

beforeEach(() => {
  called.mockReset();
  called.mockResolvedValue({ response: undefined });
});

describe('deciding a task proposal', () => {
  it('accepts the proposal by its number, shows it as being created at once, and reads the proposals, inbox and the team’s tasks again', async () => {
    const { client, invalidated, result } = deciding(useAcceptTaskProposal);

    act(() => result.current.mutate(ABOUT));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(called).toHaveBeenCalledWith('accept', {
      path: ABOUT,
      throwOnError: true,
    });
    expect(statesIn(client)).toEqual(['open', 'accepted']);
    for (const queryKey of [KEY, inboxKeys.all, taskKeys.forTeam('team_1')]) {
      expect(invalidated).toHaveBeenCalledWith({ queryKey });
    }
  });

  it('dismisses the proposal by its number', async () => {
    const { client, result } = deciding(useDismissTaskProposal);

    act(() => result.current.mutate({ ...ABOUT, because: 'Not now' }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(called).toHaveBeenCalledWith('dismiss', {
      path: ABOUT,
      body: { because: 'Not now' },
      throwOnError: true,
    });
    expect(statesIn(client)).toEqual(['open', 'dismissed']);
  });

  it('restores the proposal by its number', async () => {
    const { client, result } = deciding(useRestoreTaskProposal);
    client.setQueryData(KEY, [entry(1, 'open'), entry(2, 'dismissed')]);

    act(() => result.current.mutate(ABOUT));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(called).toHaveBeenCalledWith('restore', {
      path: ABOUT,
      throwOnError: true,
    });
    expect(statesIn(client)).toEqual(['open', 'open']);
  });

  it('reads the proposals again when the server refuses the decision', async () => {
    called.mockRejectedValue(
      new Error('Sorry, that proposal was already decided.'),
    );
    const { invalidated, result } = deciding(useAcceptTaskProposal);

    act(() => result.current.mutate(ABOUT));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidated).toHaveBeenCalledWith({ queryKey: KEY });
  });
});
