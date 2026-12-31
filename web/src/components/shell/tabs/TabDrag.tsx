import {
  closestCenter,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type Modifier,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { type ReactNode, useReducer } from 'react';

import { TAB_SLIDE } from '@/components/shell/tabs/app-tab-look';
import { AppTabGhost } from '@/components/shell/tabs/AppTabGhost';
import {
  placeOf,
  sideOf,
  STRIP_ID,
  TabDragContext,
} from '@/components/shell/tabs/tab-drag';
import { useDragGuard } from '@/hooks/useDragGuard';
import {
  type AppTab,
  type SplitSide,
  tabIconOf,
  tabLinkIn,
} from '@/lib/app-tabs';
import {
  draggedOf,
  overPlaceOf,
  slidesBack,
  TAB_IDLE,
  tabDragging,
} from '@/lib/tab-drag-machine';

type TabDragProps = {
  tabs: readonly AppTab[];
  activeId: string;
  canPlace: (id: string, side: SplitSide) => boolean;
  onMove: (id: string, to: string) => void;
  onPlace: (id: string, side: SplitSide) => void;
  onOpen: (path: string, side?: SplitSide) => void;
  children: ReactNode;
};

const DRAG_AFTER_PX = 4;

const TEAR_OFF_PX = 24;

// A tab keeps to the strip until it is torn off. A link is held by its middle.
const heldInPlace: Modifier = ({
  transform,
  active,
  activatorEvent,
  activeNodeRect,
}) => {
  if (!tabLinkIn(active?.data.current)) {
    return Math.abs(transform.y) < TEAR_OFF_PX
      ? { ...transform, y: 0 }
      : transform;
  }

  return activatorEvent instanceof PointerEvent && activeNodeRect
    ? {
        ...transform,
        x: transform.x + activatorEvent.clientX - activeNodeRect.left,
        y: transform.y + activatorEvent.clientY - activeNodeRect.top,
      }
    : transform;
};

// So near to where a link was picked up, letting go of it does nothing.
const STILL_THERE_PX = 48;

const stillThere = ({
  active,
  pointerCoordinates,
}: Parameters<CollisionDetection>[0]): boolean => {
  const from = active.rect.current.initial;

  return (
    from !== null &&
    pointerCoordinates !== null &&
    pointerCoordinates.x > from.left - STILL_THERE_PX &&
    pointerCoordinates.x < from.right + STILL_THERE_PX &&
    pointerCoordinates.y > from.top - STILL_THERE_PX &&
    pointerCoordinates.y < from.bottom + STILL_THERE_PX
  );
};

const zonesFirst: CollisionDetection = (args) => {
  const link = tabLinkIn(args.active.data.current);

  if (link && stillThere(args)) {
    return [];
  }

  const zones = args.droppableContainers.filter(({ id }) => sideOf(id));
  const inZone = pointerWithin({ ...args, droppableContainers: zones });

  if (inZone.length > 0) {
    return inZone;
  }

  if (link) {
    return pointerWithin({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        ({ id }) => id === STRIP_ID,
      ),
    });
  }

  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter(
      ({ id }) => placeOf(id) === null,
    ),
  });
};

export function TabDrag({
  tabs,
  activeId,
  canPlace,
  onMove,
  onPlace,
  onOpen,
  children,
}: TabDragProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: DRAG_AFTER_PX },
    }),
  );

  const [drag, dispatch] = useReducer(tabDragging, TAB_IDLE);
  const swallowNextClick = useDragGuard();
  const dragged = draggedOf(drag);
  const link = dragged?.link ?? null;
  const tab = tabs.find((each) => each.id === dragged?.id);
  const over = overPlaceOf(drag);

  const dropped = ({ active, over }: DragEndEvent) => {
    const place = over ? placeOf(over.id) : null;
    const side = over ? sideOf(over.id) : null;
    dispatch({ type: 'dropped', on: place });

    if (link) {
      swallowNextClick();

      if (place) {
        // What it was dragged from gives up the focus, which goes to the new tab.
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }

        onOpen(link.path, side ?? undefined);
      }
    } else if (side) {
      onPlace(String(active.id), side);
    } else if (over && active.id !== over.id) {
      onMove(String(active.id), String(over.id));
    }
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={zonesFirst}
      modifiers={[heldInPlace]}
      onDragStart={({ active }) =>
        dispatch({
          type: 'started',
          dragged: {
            id: String(active.id),
            link: tabLinkIn(active.data.current),
          },
        })
      }
      onDragOver={({ over }) =>
        dispatch({ type: 'moved', over: over ? placeOf(over.id) : null })
      }
      onDragCancel={() => dispatch({ type: 'cancelled' })}
      onDragEnd={dropped}
    >
      <TabDragContext
        value={{
          dragging: dragged !== null,
          over,
          accepts: (side) =>
            dragged !== null && (link !== null || canPlace(dragged.id, side)),
          arriving: over === 'strip' ? link : null,
        }}
      >
        {children}
      </TabDragContext>

      <DragOverlay dropAnimation={slidesBack(drag) ? TAB_SLIDE : null}>
        {tab && (
          <AppTabGhost
            tab={tab}
            icon={tabIconOf(tab.path)}
            active={tab.id === activeId}
          />
        )}
        {link && (
          <div className="w-56 -translate-x-1/2 -translate-y-1/2">
            <AppTabGhost tab={link} icon={tabIconOf(link.path)} active />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
