import { describe, expect, it } from 'vitest';

import { BOARD_IDLE, boardDragging } from '@/lib/board-drag-machine';
import type { Task } from '@/lib/task';
import { partial } from '@/test/partial';

const task = partial<Task>({ id: 'task_1', stationId: 'review' });
const landing = { stationId: 'build', afterTaskId: null };
const dragging = boardDragging(BOARD_IDLE, {
  type: 'started',
  taskId: 'task_1',
});
const over = boardDragging(dragging, { type: 'moved', landing });
const asking = boardDragging(over, {
  type: 'dropped',
  stop: { task, landing },
});

describe('boardDragging', () => {
  it('drags a task with no landing at first', () => {
    expect(dragging).toEqual({
      state: 'dragging',
      taskId: 'task_1',
      landing: null,
    });
  });

  it('follows the landing under the task', () => {
    expect(over).toEqual({ state: 'dragging', taskId: 'task_1', landing });
    expect(boardDragging(over, { type: 'moved', landing: null })).toEqual(
      dragging,
    );
  });

  it('ends a drop that stops no run', () => {
    expect(boardDragging(over, { type: 'dropped', stop: null })).toBe(
      BOARD_IDLE,
    );
  });

  it('asks before a drop that stops a run, with no landing left on the board', () => {
    expect(asking).toEqual({ state: 'asking', task, landing });
  });

  it('ends once the question is answered', () => {
    expect(boardDragging(asking, { type: 'answered' })).toBe(BOARD_IDLE);
  });

  it('forgets the landing when the drag is cancelled', () => {
    expect(boardDragging(over, { type: 'cancelled' })).toBe(BOARD_IDLE);
  });

  it('refuses a drag while it asks or drags', () => {
    expect(boardDragging(asking, { type: 'started', taskId: 'task_2' })).toBe(
      asking,
    );
    expect(boardDragging(over, { type: 'started', taskId: 'task_2' })).toBe(
      over,
    );
  });

  it('refuses drag events without a drag', () => {
    for (const drag of [BOARD_IDLE, asking]) {
      expect(boardDragging(drag, { type: 'moved', landing })).toBe(drag);
      expect(boardDragging(drag, { type: 'dropped', stop: null })).toBe(drag);
      expect(boardDragging(drag, { type: 'cancelled' })).toBe(drag);
    }
  });

  it('refuses an answer without a question', () => {
    expect(boardDragging(BOARD_IDLE, { type: 'answered' })).toBe(BOARD_IDLE);
    expect(boardDragging(over, { type: 'answered' })).toBe(over);
  });
});
