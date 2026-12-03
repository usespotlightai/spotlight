import type { SplitSide } from '@/lib/app-tabs';

export type TabDragging =
  | { readonly state: 'idle' }
  | {
      readonly state: 'dragging';
      readonly tabId: string;
      readonly over: SplitSide | null;
    }
  | { readonly state: 'placed' };

export type TabDragEvent =
  | { readonly type: 'started'; readonly tabId: string }
  | { readonly type: 'moved'; readonly over: SplitSide | null }
  | { readonly type: 'dropped'; readonly on: SplitSide | null }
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
        : { state: 'dragging', tabId: event.tabId, over: null };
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

export const draggedTabOf = (drag: TabDragging): string | null =>
  drag.state === 'dragging' ? drag.tabId : null;

export const overSideOf = (drag: TabDragging): SplitSide | null =>
  drag.state === 'dragging' ? drag.over : null;

export const slidesBack = (drag: TabDragging): boolean =>
  drag.state === 'idle' || (drag.state === 'dragging' && drag.over === null);
