import { describe, expect, it } from 'vitest';

import {
  draggedTabOf,
  overSideOf,
  slidesBack,
  TAB_IDLE,
  tabDragging,
} from '@/lib/tab-drag-machine';

const dragging = tabDragging(TAB_IDLE, { type: 'started', tabId: 'tab_1' });
const overLeft = tabDragging(dragging, { type: 'moved', over: 'left' });
const placed = tabDragging(overLeft, { type: 'dropped', on: 'left' });

describe('tabDragging', () => {
  it('drags a tab over nothing at first', () => {
    expect(dragging).toEqual({ state: 'dragging', tabId: 'tab_1', over: null });
    expect(draggedTabOf(dragging)).toBe('tab_1');
    expect(overSideOf(dragging)).toBeNull();
    expect(slidesBack(dragging)).toBe(true);
  });

  it('follows the side under the tab', () => {
    expect(overSideOf(overLeft)).toBe('left');
    expect(slidesBack(overLeft)).toBe(false);
    expect(
      overSideOf(tabDragging(overLeft, { type: 'moved', over: null })),
    ).toBeNull();
  });

  it('places the tab on the side it is dropped on, with no slide back', () => {
    expect(placed).toEqual({ state: 'placed' });
    expect(draggedTabOf(placed)).toBeNull();
    expect(overSideOf(placed)).toBeNull();
    expect(slidesBack(placed)).toBe(false);
  });

  it('slides back after a drop on the strip', () => {
    const dropped = tabDragging(dragging, { type: 'dropped', on: null });

    expect(dropped).toBe(TAB_IDLE);
    expect(slidesBack(dropped)).toBe(true);
  });

  it('forgets the side when the drag is cancelled over it', () => {
    const cancelled = tabDragging(overLeft, { type: 'cancelled' });

    expect(cancelled).toBe(TAB_IDLE);
    expect(overSideOf(cancelled)).toBeNull();
    expect(slidesBack(cancelled)).toBe(true);
  });

  it('starts a new drag after a placed one', () => {
    expect(tabDragging(placed, { type: 'started', tabId: 'tab_2' })).toEqual({
      state: 'dragging',
      tabId: 'tab_2',
      over: null,
    });
  });

  it('refuses moves, drops and cancels without a drag', () => {
    for (const drag of [TAB_IDLE, placed]) {
      expect(tabDragging(drag, { type: 'moved', over: 'right' })).toBe(drag);
      expect(tabDragging(drag, { type: 'dropped', on: 'right' })).toBe(drag);
      expect(tabDragging(drag, { type: 'cancelled' })).toBe(drag);
    }
  });

  it('refuses a second start during a drag and an unchanged side', () => {
    expect(tabDragging(dragging, { type: 'started', tabId: 'tab_2' })).toBe(
      dragging,
    );
    expect(tabDragging(overLeft, { type: 'moved', over: 'left' })).toBe(
      overLeft,
    );
  });
});
