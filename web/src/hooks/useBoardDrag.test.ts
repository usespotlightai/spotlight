import type { Active, DragEndEvent, DragStartEvent, Over } from '@dnd-kit/core';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useBoardDrag } from '@/hooks/useBoardDrag';
import type { StationResponseDto } from '@/lib/api';
import type { Task } from '@/lib/task';
import { partial } from '@/test/partial';

const moved = vi.fn();

vi.mock('@/hooks/api/useMoveTask', () => ({
  useMoveTask: () => ({ mutate: moved }),
}));

const stations = [
  partial<StationResponseDto>({
    id: 'backlog',
    name: 'Backlog',
    kind: 'backlog',
  }),
  partial<StationResponseDto>({ id: 'build', name: 'Build', kind: 'work' }),
  partial<StationResponseDto>({
    id: 'completed',
    name: 'Completed',
    kind: 'completed',
  }),
];

const task = (over: Partial<Task> = {}) =>
  partial<Task>({
    id: 'task_1',
    stationId: 'build',
    revision: 3,
    title: 'Fix the queue',
    progress: null,
    hold: null,
    handMoves: stations.map(({ id }) => ({
      stationId: id,
      denial: null,
      skips: [],
      sendsBack: false,
      reroutes: false,
    })),
    ...over,
  });

const dropped = (stationId: string) =>
  partial<DragEndEvent>({
    active: partial<Active>({
      id: 'task_1',
      data: { current: { kind: 'task' } },
    }),
    over: partial<Over>({
      id: stationId,
      data: { current: { kind: 'station', stationId } },
    }),
  });

const started = partial<DragStartEvent>({
  active: partial<Active>({
    id: 'task_1',
    data: { current: { kind: 'task' } },
  }),
});

const boardWith = (moving: Task) =>
  renderHook(() =>
    useBoardDrag({
      teamId: 'team_1',
      lineId: 'line_1',
      tasks: [moving],
      stations,
    }),
  ).result;

const MOVE = {
  teamId: 'team_1',
  lineId: 'line_1',
  taskId: 'task_1',
  revision: 3,
  stationId: 'completed',
  afterTaskId: null,
};

describe('useBoardDrag', () => {
  beforeEach(() => moved.mockClear());

  it('moves a task that no run works to the completed station at once', () => {
    const board = boardWith(task());

    act(() => board.current.handlers.onDragStart(started));
    act(() => board.current.handlers.onDragEnd(dropped('completed')));

    expect(moved).toHaveBeenCalledWith(MOVE);
    expect(board.current.stopping).toBeNull();
  });

  it('asks before it moves a task in progress to the completed station', () => {
    const board = boardWith(task({ progress: 'in-progress' }));

    act(() => board.current.handlers.onDragStart(started));
    act(() => board.current.handlers.onDragEnd(dropped('completed')));

    expect(moved).not.toHaveBeenCalled();
    expect(board.current.stopping?.task.id).toBe('task_1');
  });

  it('moves the task in progress once the person confirms', () => {
    const board = boardWith(task({ progress: 'in-progress' }));

    act(() => board.current.handlers.onDragStart(started));
    act(() => board.current.handlers.onDragEnd(dropped('completed')));
    act(() => board.current.confirmStop());

    expect(moved).toHaveBeenCalledWith(MOVE);
    expect(board.current.stopping).toBeNull();
  });

  it('leaves the task in progress where it is when the person declines', () => {
    const board = boardWith(task({ progress: 'in-progress' }));

    act(() => board.current.handlers.onDragStart(started));
    act(() => board.current.handlers.onDragEnd(dropped('completed')));
    act(() => board.current.cancelStop());

    expect(moved).not.toHaveBeenCalled();
    expect(board.current.stopping).toBeNull();
  });
});
