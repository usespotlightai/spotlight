import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TaskLinkChips } from '@/components/features/board/task/TaskLinkChips';

const linked = (title: string) => ({
  id: `id_${title}`,
  title,
  teamId: 'team_1',
  station: { color: '#a1a1aa', position: 0, count: 4 },
});

describe('TaskLinkChips', () => {
  it('counts the open tasks a task is blocked by, and names them only in the tooltip', () => {
    render(
      <TaskLinkChips
        task={{ blockedBy: [linked('Web 1/4'), linked('Web 2/4')], blocks: [] }}
      />,
    );

    const chip = screen.getByRole('img', { name: 'Blocked' });

    expect(chip).toHaveTextContent('2');
    expect(chip).toHaveAccessibleDescription(
      'This task starts once all blocking tasks are complete. Blocked by: Web 1/4, Web 2/4.',
    );
    expect(
      screen.queryByRole('img', { name: 'Blocking' }),
    ).not.toBeInTheDocument();
  });

  it('counts the open tasks that wait for a task', () => {
    render(
      <TaskLinkChips task={{ blockedBy: [], blocks: [linked('Web 3/4')] }} />,
    );

    expect(
      screen.getByRole('img', { name: 'Blocking' }),
    ).toHaveAccessibleDescription(
      'Each task starts once all its blockers are complete. Blocks: Web 3/4.',
    );
  });

  it('shows nothing for a task with no open links', () => {
    const { container } = render(
      <TaskLinkChips task={{ blockedBy: [], blocks: [] }} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
