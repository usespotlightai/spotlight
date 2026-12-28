import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RunProposedTasks } from '@/components/features/inbox/proposals/RunProposedTasks';
import type { Proposal } from '@/lib/chat';
import type { TaskProposal } from '@/lib/task-proposal';

const refetch = vi.fn();
const proposalsState = {
  data: undefined as TaskProposal[] | undefined,
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  refetch,
};
const accept = {
  mutateAsync: vi.fn(() => Promise.resolve()),
  isPending: false,
};
const dismiss = {
  mutateAsync: vi.fn(() => Promise.resolve()),
  isPending: false,
};
const restore = { mutate: vi.fn(), isPending: false };

vi.mock('@/hooks/api/useTaskProposals', () => ({
  useTaskProposals: () => proposalsState,
}));
vi.mock('@/hooks/api/useAcceptTaskProposal', () => ({
  useAcceptTaskProposal: () => accept,
}));
vi.mock('@/hooks/api/useDismissTaskProposal', () => ({
  useDismissTaskProposal: () => dismiss,
}));
vi.mock('@/hooks/api/useRestoreTaskProposal', () => ({
  useRestoreTaskProposal: () => restore,
}));

const ABOUT = {
  slug: 'acme',
  teamId: 'team_1',
  taskId: 'task_1',
  runId: 'run_2',
};

const proposed = (
  number: number,
  title: string,
  over: Partial<Proposal> = {},
  runId = 'run_2',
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
    title,
    description: null,
    state: 'open',
    taskId: null,
    blockedBy: [],
    blockedByTasks: [],
    replacedBy: null,
    dismissedBecause: null,
    ...over,
  },
});

const showing = (proposals: TaskProposal[]) => {
  proposalsState.data = proposals;
  return render(
    <MemoryRouter>
      <RunProposedTasks {...ABOUT} />
    </MemoryRouter>,
  );
};

beforeEach(() => {
  accept.mutateAsync.mockClear();
  dismiss.mutateAsync.mockClear();
  restore.mutate.mockReset();
  proposalsState.isPending = false;
  proposalsState.errorUpdateCount = 0;
});

describe('RunProposedTasks', () => {
  it('lists only the tasks this run proposed', () => {
    showing([
      proposed(1, 'From an earlier run', {}, 'run_1'),
      proposed(2, 'Back off on a 503'),
      proposed(3, 'Document Retry-After'),
    ]);

    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByText('From an earlier run')).not.toBeInTheDocument();
  });

  it('names what each task waits for: earlier proposals of any run and existing tasks, this task too', () => {
    showing([
      proposed(1, 'From an earlier run', {}, 'run_1'),
      proposed(2, 'Back off on a 503', {
        blockedByTasks: [{ taskId: 'task_1', title: 'Send Retry-After' }],
      }),
      proposed(3, 'Document Retry-After', { blockedBy: [1, 2] }),
    ]);

    const [second, third] = screen.getAllByRole('listitem');
    expect(within(second).getByText('Send Retry-After')).toBeInTheDocument();
    expect(within(third).getByText('From an earlier run')).toHaveAttribute(
      'data-slot',
      'mention',
    );
    expect(within(third).getByText('Back off on a 503')).toHaveAttribute(
      'data-slot',
      'mention',
    );
  });

  it('says how many tasks the run proposed and how many wait for a decision', () => {
    showing([
      proposed(1, 'Back off on a 503'),
      proposed(2, 'Show shed load', { state: 'dismissed' }),
    ]);

    expect(
      screen.getByRole('button', {
        name: 'This run proposed 2 tasks, 1 pending',
      }),
    ).toHaveAttribute('aria-expanded', 'true');
  });

  it('creates a proposed task by its number on the task', async () => {
    showing([proposed(4, 'Back off on a 503')]);

    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));

    expect(accept.mutateAsync).toHaveBeenCalledWith({
      teamId: 'team_1',
      taskId: 'task_1',
      number: 4,
    });
  });

  it('dismisses a proposed task', async () => {
    showing([proposed(4, 'Back off on a 503')]);

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await userEvent.type(screen.getByRole('textbox'), 'Not now{Enter}');

    expect(dismiss.mutateAsync).toHaveBeenCalledWith({
      teamId: 'team_1',
      taskId: 'task_1',
      number: 4,
      because: 'Not now',
    });
  });

  it('restores a dismissed proposal', async () => {
    showing([proposed(4, 'Show shed load', { state: 'dismissed' })]);

    await userEvent.click(
      screen.getByRole('button', { name: 'Restore Show shed load' }),
    );

    expect(restore.mutate).toHaveBeenCalledWith({
      teamId: 'team_1',
      taskId: 'task_1',
      number: 4,
    });
  });

  it('links to the task a proposal became', () => {
    showing([
      proposed(1, 'Back off on a 503', { state: 'created', taskId: 'task_9' }),
    ]);

    expect(
      screen.getByRole('link', { name: 'Back off on a 503' }),
    ).toHaveAttribute('href', expect.stringContaining('/tasks/task_9'));
    expect(
      screen.queryByRole('button', { name: 'Create task' }),
    ).not.toBeInTheDocument();
  });

  it('shows nothing when the run proposed no task', () => {
    const { container } = showing([proposed(1, 'Elsewhere', {}, 'run_1')]);

    expect(container).toBeEmptyDOMElement();
  });

  it('keeps its place while the proposals load', () => {
    proposalsState.data = undefined;
    proposalsState.isPending = true;
    render(<RunProposedTasks {...ABOUT} />);

    expect(
      screen.getByRole('status', {
        name: 'Loading proposed tasks',
      }),
    ).toBeInTheDocument();
  });

  it('offers to try again when the proposals could not be loaded', async () => {
    proposalsState.data = undefined;
    proposalsState.errorUpdateCount = 1;
    render(<RunProposedTasks {...ABOUT} />);

    await userEvent.click(screen.getByRole('button', { name: /Try again/ }));

    expect(refetch).toHaveBeenCalled();
  });
});
