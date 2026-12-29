import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useDockedTaskProposals } from '@/components/features/inbox/proposals/useDockedTaskProposals';
import type { Proposal } from '@/lib/chat';
import type { TaskProposal } from '@/lib/task-proposal';

const asked: (string | undefined)[] = [];
let proposals: TaskProposal[] = [];

vi.mock('@/hooks/api/useTaskProposals', () => ({
  useTaskProposals: (teamId: string | undefined) => {
    asked.push(teamId);
    return { data: proposals };
  },
}));

const proposed = (
  number: number,
  runId: string,
  state: Proposal['state'] = 'open',
): TaskProposal => ({
  number,
  runId,
  proposedAt: '2026-11-28T10:00:00.000Z',
  attachments: [],
  proposal: {
    lineId: 'line_1',
    lineName: 'Delivery',
    stationId: 'station_1',
    stationName: 'Implementation',
    stationColor: '#4f8cf7',
    stationPosition: 2,
    stationCount: 5,
    title: `Proposal ${number}`,
    description: null,
    state,
    taskId: null,
    blockedBy: [],
    blockedByTasks: [],
    replacedBy: null,
    dismissedBecause: null,
  },
});

const docking = (runIds: readonly string[]) =>
  renderHook(() =>
    useDockedTaskProposals({
      slug: 'acme',
      teamId: 'team_1',
      taskId: 'task_1',
      runIds,
    }),
  ).result.current.docked;

describe('useDockedTaskProposals', () => {
  it('docks each proposal still to decide of the runs it is given, in one group', () => {
    proposals = [
      proposed(1, 'run_1'),
      proposed(2, 'run_1', 'dismissed'),
      proposed(3, 'run_2'),
      proposed(4, 'run_3'),
      proposed(5, 'run_1', 'accepted'),
    ];

    expect(
      docking(['run_1', 'run_2']).map(({ id, label, group }) => ({
        id,
        label,
        group,
      })),
    ).toEqual([
      { id: 'task-proposal-1', label: 'Proposal 1', group: 'Tasks proposed' },
      { id: 'task-proposal-3', label: 'Proposal 3', group: 'Tasks proposed' },
      { id: 'task-proposal-5', label: 'Proposal 5', group: 'Tasks proposed' },
    ]);
  });

  it('reads no proposals while no run asks about them', () => {
    asked.length = 0;

    expect(docking([])).toEqual([]);
    expect(asked).toEqual([undefined]);
  });
});
