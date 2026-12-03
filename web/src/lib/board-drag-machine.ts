import type { Landing } from '@/lib/dragging';
import type { Task } from '@/lib/task';

export type StopAsked = {
  readonly task: Task;
  readonly landing: Landing;
};

export type BoardDragging =
  | { readonly state: 'idle' }
  | {
      readonly state: 'dragging';
      readonly taskId: string;
      readonly landing: Landing | null;
    }
  | ({ readonly state: 'asking' } & StopAsked);

export type BoardDragEvent =
  | { readonly type: 'started'; readonly taskId: string }
  | { readonly type: 'moved'; readonly landing: Landing | null }
  | { readonly type: 'dropped'; readonly stop: StopAsked | null }
  | { readonly type: 'cancelled' }
  | { readonly type: 'answered' };

export const BOARD_IDLE: BoardDragging = { state: 'idle' };

export const boardDragging = (
  drag: BoardDragging,
  event: BoardDragEvent,
): BoardDragging => {
  switch (event.type) {
    case 'started':
      return drag.state === 'idle'
        ? { state: 'dragging', taskId: event.taskId, landing: null }
        : drag;
    case 'moved':
      return drag.state === 'dragging'
        ? { ...drag, landing: event.landing }
        : drag;
    case 'dropped':
      if (drag.state !== 'dragging') {
        return drag;
      }

      return event.stop === null
        ? BOARD_IDLE
        : { state: 'asking', ...event.stop };
    case 'cancelled':
      return drag.state === 'dragging' ? BOARD_IDLE : drag;
    case 'answered':
      return drag.state === 'asking' ? BOARD_IDLE : drag;
  }
};
