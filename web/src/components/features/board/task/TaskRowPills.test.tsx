import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TaskRowPills } from '@/components/features/board/task/TaskRowPills';
import type { TaskPullRequest } from '@/lib/pull-request-state';
import type { Task } from '@/lib/task';
import { partial } from '@/test/partial';

const pullRequestAt = (url: string): TaskPullRequest => ({
  url,
  state: 'open',
  title: 'Drain the stuck retry queues',
  author: 'octocat',
  authorImage: null,
  additions: 12,
  deletions: 3,
  changedFiles: 2,
  updatedAt: '2026-12-15T10:00:00.000Z',
  checks: null,
});

const URLS = [
  'https://github.com/acme/api/pull/433',
  'https://github.com/acme/web/pull/91',
];

const task = (over: Partial<Task> = {}) =>
  partial<Task>({
    id: 'task_1',
    title: 'Drain the stuck retry queues',
    progress: null,
    hold: null,
    waitingForYou: false,
    awaitingReview: null,
    pullRequests: URLS,
    blockedBy: [],
    blocks: [],
    ...over,
  });

const state = { data: [] as TaskPullRequest[] };

vi.mock('@/hooks/api/useTaskPullRequests', () => ({
  useBoardTaskPullRequests: () => ({ data: state.data }),
}));

const renderIn = (ui: ReactElement) =>
  render(<MemoryRouter>{ui}</MemoryRouter>);

const columns = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-slot="task-row-pills"]')?.style
    .gridTemplateColumns;

beforeEach(() => {
  state.data = [];
});

describe('TaskRowPills', () => {
  it('shows nothing for a task with no pull request, state or link', () => {
    const { container } = renderIn(
      <TaskRowPills teamId="team_1" task={task({ pullRequests: [] })} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('shows a pill for each pull request, then the state of the task', () => {
    state.data = URLS.map(pullRequestAt);

    renderIn(
      <TaskRowPills teamId="team_1" task={task({ progress: 'in-progress' })} />,
    );

    expect(
      screen
        .getAllByRole('link')
        .map((each) => each.getAttribute('aria-label')),
    ).toEqual([
      'Pull request 433 in acme/api, open',
      'Pull request 91 in acme/web, open',
    ]);
    expect(screen.getByText('In progress')).toBeInTheDocument();
  });

  it('lets every pill but the last collapse, the state among them', () => {
    state.data = URLS.map(pullRequestAt);

    const { container } = renderIn(
      <TaskRowPills teamId="team_1" task={task({ waitingForYou: true })} />,
    );

    expect(columns(container)).toBe(
      'repeat(2, minmax(3rem, max-content)) max-content',
    );
  });

  it('keeps a lone state at its full width', () => {
    const { container } = renderIn(
      <TaskRowPills
        teamId="team_1"
        task={task({ pullRequests: [], progress: 'queued' })}
      />,
    );

    expect(columns(container)).toBe('max-content');
  });
});
