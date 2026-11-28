import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { TaskState } from '@/components/features/board/task/TaskState';
import type { Task } from '@/lib/task';
import { partial } from '@/test/partial';

const task = (over: Partial<Task> = {}) =>
  partial<Task>({
    id: 'task_1',
    stationId: 'station_1',
    title: 'Fix the queue',
    description: null,
    createdAt: '2026-08-28T09:15:00.000Z',
    progress: null,
    awaitingReview: null,
    waitingForYou: false,
    note: null,
    blockedBy: [],
    blocks: [],
    ...over,
  });

vi.mock('@/hooks/useMe', () => ({
  useMe: () => ({ id: 'user_1', name: 'Leon', image: null }),
}));

const renderIn = (ui: ReactElement) =>
  render(<MemoryRouter>{ui}</MemoryRouter>);

describe('TaskState', () => {
  it('says a person put the task on hold, before anything else', () => {
    renderIn(
      <TaskState
        task={task({
          progress: 'in-progress',
          hold: {
            by: { id: 'user_2', name: 'Maya', image: null },
            startedAt: '2026-08-28T10:00:00.000Z',
            runId: 'run_1',
            heldMoveTo: null,
            chatId: null,
            viewerDrives: true,
            viewerEnds: true,
          },
        })}
      />,
    );

    expect(screen.getByText('On hold')).toBeInTheDocument();
    expect(screen.queryByText('In progress')).not.toBeInTheDocument();
  });

  it('flags a blocked task, and names its blockers only in the tooltip', () => {
    renderIn(
      <TaskState
        task={task({
          blockedBy: [{ id: 'task_0', title: 'Web 1/4', teamId: 'team_1' }],
        })}
      />,
    );

    expect(screen.getByRole('img', { name: 'Blocked' })).toHaveAccessibleDescription(
      'The task starts when each blocker is completed. Blocked by: Web 1/4.',
    );
    expect(screen.queryByText('Web 1/4')).not.toBeInTheDocument();
  });

  it('says nothing about a task that is simply waiting its turn', () => {
    const { container } = renderIn(<TaskState task={task()} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('marks a task a runner is working', () => {
    renderIn(<TaskState task={task({ progress: 'in-progress' })} />);

    expect(screen.getByText('In progress')).toBeInTheDocument();
  });

  it('marks a task whose run waits for a runner as queued, not in progress', () => {
    renderIn(<TaskState task={task({ progress: 'queued' })} />);

    expect(screen.getByText('Queued')).toBeInTheDocument();
    expect(screen.queryByText('In progress')).not.toBeInTheDocument();
  });

  it('marks a task that is waiting for you', () => {
    renderIn(
      <TaskState
        task={task({
          awaitingReview: { conversationId: 'task_1:5' },
          waitingForYou: true,
        })}
      />,
    );

    expect(screen.getByText('Waiting for you')).toBeInTheDocument();
  });

  it('says nothing is waiting for you while the question waits for someone else', () => {
    const { container } = renderIn(
      <TaskState
        task={task({
          awaitingReview: { conversationId: 'task_1:5' },
          waitingForYou: false,
        })}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('leads to the conversation waiting on them', () => {
    renderIn(
      <TaskState
        task={task({
          awaitingReview: { conversationId: 'task_1:5' },
          waitingForYou: true,
        })}
        stateTo="/w/acme/inbox/task_1%3A5"
      />,
    );

    expect(
      screen.getByRole('link', { name: /Waiting for you/ }),
    ).toHaveAttribute('href', '/w/acme/inbox/task_1%3A5');
  });

  it('asks for a person ahead of saying it is being worked', () => {
    renderIn(
      <TaskState
        task={task({
          progress: 'in-progress',
          awaitingReview: { conversationId: 'task_1:5' },
          waitingForYou: true,
        })}
      />,
    );

    expect(screen.getByText('Waiting for you')).toBeInTheDocument();
    expect(screen.queryByText('In progress')).not.toBeInTheDocument();
  });
});
