import type { SplitSide, TabLink } from '@/lib/app-tabs';

// A tab, or a link that becomes one.
export type Dragged = {
  readonly id: string;
  readonly link: TabLink | null;
};

// The strip takes only a link: a tab is there already.
export type DropPlace = SplitSide | 'strip';

export type TabDragging =
  | { readonly state: 'idle' }
  | {
      readonly state: 'dragging';
      readonly dragged: Dragged;
      readonly over: DropPlace | null;
    }
  | { readonly state: 'placed' };

export type TabDragEvent =
  | { readonly type: 'started'; readonly dragged: Dragged }
  | { readonly type: 'moved'; readonly over: DropPlace | null }
  | { readonly type: 'dropped'; readonly on: DropPlace | null }
  | { readonly type: 'cancelled' };

export const TAB_IDLE: TabDragging = { state: 'idle' };

const PLACED: TabDragging = { state: 'placed' };

export const tabDragging = (
  drag: TabDragging,
  event: TabDragEvent,
): TabDragging => {
  switch (event.type) {
    case 'started':
      return drag.state === 'dragging'
        ? drag
        : { state: 'dragging', dragged: event.dragged, over: null };
    case 'moved':
      return drag.state === 'dragging' && drag.over !== event.over
        ? { ...drag, over: event.over }
        : drag;
    case 'dropped':
      if (drag.state !== 'dragging') {
        return drag;
      }

      return event.on === null ? TAB_IDLE : PLACED;
    case 'cancelled':
      return drag.state === 'dragging' ? TAB_IDLE : drag;
  }
};

export const draggedOf = (drag: TabDragging): Dragged | null =>
  drag.state === 'dragging' ? drag.dragged : null;

export const overPlaceOf = (drag: TabDragging): DropPlace | null =>
  drag.state === 'dragging' ? drag.over : null;

export const slidesBack = (drag: TabDragging): boolean =>
  drag.state === 'idle' || (drag.state === 'dragging' && drag.over === null);
