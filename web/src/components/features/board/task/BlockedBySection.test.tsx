import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BlockedBySection } from '@/components/features/board/task/BlockedBySection';
import type { Task } from '@/lib/task';
import { partial } from '@/test/partial';

const blocked = vi.fn();

const task = (over: Partial<Task> = {}) =>
  partial<Task>({
    id: 'task_2',
    stationId: 'station_backlog',
    title: 'Web 2/4',
    finished: false,
    blockedBy: [],
    blocks: [],
    related: [],
    blockable: true,
    ...over,
  });

const BOARD = [
  task({ id: 'task_1', title: 'Web 1/4' }),
  task(),
  task({ id: 'task_3', title: 'Web 3/4' }),
];

vi.mock('@/hooks/api/useTasks', () => ({
  useTasks: () => ({ data: BOARD }),
}));
vi.mock('@/hooks/api/useBlockTask', () => ({
  useBlockTask: () => ({ mutate: blocked }),
}));

const renderWith = (shown: Task) =>
  render(
    <MemoryRouter>
      <BlockedBySection slug="acme" teamId="team_1" task={shown} />
    </MemoryRouter>,
  );

describe('BlockedBySection', () => {
  beforeEach(() => {
    blocked.mockClear();
  });

  it('adds another open task of the team as a blocker', async () => {
    renderWith(task());

    await userEvent.click(screen.getByRole('button', { name: 'Add blocker' }));

    expect(
      screen.queryByRole('menuitem', { name: 'Web 2/4' }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Web 1/4' }),
    );

    expect(blocked).toHaveBeenCalledWith({
      teamId: 'team_1',
      taskId: 'task_2',
      blockedBy: [
        { id: 'task_1', title: 'Web 1/4', teamId: 'team_1', station: null },
      ],
      was: [],
    });
  });

  it('does not offer a task that already blocks it or waits for it', async () => {
    renderWith(
      task({
        blockedBy: [
          { id: 'task_1', title: 'Web 1/4', teamId: 'team_1', station: null },
        ],
        blocks: [
          { id: 'task_3', title: 'Web 3/4', teamId: 'team_1', station: null },
        ],
      }),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Add blocker' }));

    expect(await screen.findByText('No other open tasks.')).toBeInTheDocument();
  });

  it('removes one blocker and keeps the others', async () => {
    const first = {
      id: 'task_1',
      title: 'Web 1/4',
      teamId: 'team_1',
      station: null,
    };
    const second = {
      id: 'task_3',
      title: 'Web 3/4',
      teamId: 'team_1',
      station: null,
    };

    renderWith(task({ blockedBy: [first, second] }));

    expect(screen.getByRole('link', { name: 'Web 1/4' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/tasks/task_1',
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Remove blocker Web 1/4' }),
    );

    expect(blocked).toHaveBeenCalledWith({
      teamId: 'team_1',
      taskId: 'task_2',
      blockedBy: [second],
      was: [first.id, second.id],
    });
  });

  it('shows a blocker on a team the person does not see without its title or a link', () => {
    renderWith(
      task({
        blockedBy: [
          { id: 'task_9', title: null, teamId: 'team_2', station: null },
        ],
      }),
    );

    expect(screen.getByText('A task on another team')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows nothing for a started task that waits for nothing', () => {
    const { container } = renderWith(task({ blockable: false }));

    expect(container).toBeEmptyDOMElement();
  });
});
