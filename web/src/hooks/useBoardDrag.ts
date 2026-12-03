import {
  type Collision,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DroppableContainer,
  pointerWithin,
  rectIntersection,
  type SensorDescriptor,
  type SensorOptions,
} from '@dnd-kit/core';
import { useReducer } from 'react';

import { useMoveTask } from '@/hooks/api/useMoveTask';
import { useDragGuard } from '@/hooks/useDragGuard';
import { useDragSensors } from '@/hooks/useDragSensors';
import type { StationResponseDto } from '@/lib/api';
import {
  BOARD_IDLE,
  boardDragging,
  type StopAsked,
} from '@/lib/board-drag-machine';
import { type Landing, landingFor } from '@/lib/dragging';
import { nonEmpty } from '@/lib/non-empty';
import { mayLand, stopsRun, type Task } from '@/lib/task';

const kindOf = (
  collision: Collision,
  containers: readonly DroppableContainer[],
): unknown =>
  containers.find((each) => each.id === collision.id)?.data.current?.kind;

const dropping: CollisionDetection = (args) => {
  const under = pointerWithin(args);
  const collisions = under.length > 0 ? under : rectIntersection(args);
  const onTasks = collisions.filter(
    (each) => kindOf(each, args.droppableContainers) === 'task',
  );

  return onTasks.length > 0 ? onTasks : collisions;
};

type Board = {
  readonly teamId: string | undefined;
  readonly lineId: string;
  readonly tasks: readonly Task[];
  readonly stations: readonly StationResponseDto[];
};

type BoardDragResult = {
  sensors: SensorDescriptor<SensorOptions>[];
  collisionDetection: CollisionDetection;
  draggedId: string | null;
  landing: Landing | null;
  stopping: StopAsked | null;
  confirmStop: () => void;
  cancelStop: () => void;
  handlers: {
    onDragStart: ({ active }: DragStartEvent) => void;
    onDragOver: ({ active, over }: DragOverEvent) => void;
    onDragCancel: () => void;
    onDragEnd: (event: DragEndEvent) => void;
  };
};

export function useBoardDrag(board: Board): BoardDragResult {
  const moveTask = useMoveTask();
  const swallowNextClick = useDragGuard();

  const [drag, dispatch] = useReducer(boardDragging, BOARD_IDLE);

  const sensors = useDragSensors();

  const landingOver = (moving: Task, over: DragOverEvent['over']) => {
    const target =
      over &&
      landingFor(board.tasks, moving.id, {
        kind: over.data.current?.kind === 'task' ? 'task' : 'station',
        id: String(over.id),
        stationId: String(over.data.current?.stationId ?? over.id),
      });

    return target && mayLand(moving, target.stationId) ? target : null;
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    const moving = board.tasks.find((each) => each.id === active.id);

    dispatch({
      type: 'moved',
      landing:
        over && moving && active.data.current?.kind === 'task'
          ? landingOver(moving, over)
          : null,
    });
  };

  const move = (task: Task, target: Landing) => {
    if (!nonEmpty(board.teamId)) {
      return;
    }

    moveTask.mutate({
      teamId: board.teamId,
      lineId: board.lineId,
      taskId: task.id,
      revision: task.revision,
      ...target,
    });
  };

  const drop = ({ active, over }: DragEndEvent): StopAsked | null => {
    if (
      !over ||
      !nonEmpty(board.teamId) ||
      active.id === over.id ||
      active.data.current?.kind !== 'task'
    ) {
      return null;
    }

    const moving = board.tasks.find((each) => each.id === active.id);
    const target = moving ? landingOver(moving, over) : null;

    if (!moving || !target) {
      return null;
    }

    if (stopsRun(board.stations, moving, target.stationId)) {
      return { task: moving, landing: target };
    }

    move(moving, target);
    return null;
  };

  return {
    sensors,
    collisionDetection: dropping,
    draggedId: drag.state === 'dragging' ? drag.taskId : null,
    landing: drag.state === 'dragging' ? drag.landing : null,
    stopping:
      drag.state === 'asking'
        ? { task: drag.task, landing: drag.landing }
        : null,
    confirmStop: () => {
      if (drag.state === 'asking') {
        move(drag.task, drag.landing);
      }
      dispatch({ type: 'answered' });
    },
    cancelStop: () => dispatch({ type: 'answered' }),
    handlers: {
      onDragStart: ({ active }: DragStartEvent) =>
        dispatch({ type: 'started', taskId: String(active.id) }),
      onDragOver,
      onDragCancel: () => {
        dispatch({ type: 'cancelled' });
        swallowNextClick();
      },
      onDragEnd: (event: DragEndEvent) => {
        swallowNextClick();
        if (drag.state === 'dragging') {
          dispatch({ type: 'dropped', stop: drop(event) });
        }
      },
    },
  };
}
