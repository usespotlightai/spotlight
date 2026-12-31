import { describe, expect, it } from 'vitest';

import {
  draggedOf,
  overPlaceOf,
  slidesBack,
  TAB_IDLE,
  tabDragging,
} from '@/lib/tab-drag-machine';

const TAB = { id: 'tab_1', link: null };
const OTHER = { id: 'tab_2', link: null };

const dragging = tabDragging(TAB_IDLE, { type: 'started', dragged: TAB });
const overLeft = tabDragging(dragging, { type: 'moved', over: 'left' });
const placed = tabDragging(overLeft, { type: 'dropped', on: 'left' });

describe('tabDragging', () => {
  it('drags a tab over nothing at first', () => {
    expect(dragging).toEqual({ state: 'dragging', dragged: TAB, over: null });
    expect(draggedOf(dragging)).toBe(TAB);
    expect(overPlaceOf(dragging)).toBeNull();
    expect(slidesBack(dragging)).toBe(true);
  });

  it('follows the side under the tab', () => {
    expect(overPlaceOf(overLeft)).toBe('left');
    expect(slidesBack(overLeft)).toBe(false);
    expect(
      overPlaceOf(tabDragging(overLeft, { type: 'moved', over: null })),
    ).toBeNull();
  });

  it('places the tab on the side it is dropped on, with no slide back', () => {
    expect(placed).toEqual({ state: 'placed' });
    expect(draggedOf(placed)).toBeNull();
    expect(overPlaceOf(placed)).toBeNull();
    expect(slidesBack(placed)).toBe(false);
  });

  it('slides back after a drop on the strip', () => {
    const dropped = tabDragging(dragging, { type: 'dropped', on: null });

    expect(dropped).toBe(TAB_IDLE);
    expect(slidesBack(dropped)).toBe(true);
  });

  it('leaves a link on the strip, with no slide back', () => {
    const link = { path: '/w/acme/agents', title: 'Agents' };
    const dragged = tabDragging(TAB_IDLE, {
      type: 'started',
      dragged: { id: 'link_1', link },
    });
    const over = tabDragging(dragged, { type: 'moved', over: 'strip' });

    expect(draggedOf(over)?.link).toBe(link);
    expect(slidesBack(over)).toBe(false);
    expect(
      slidesBack(tabDragging(over, { type: 'dropped', on: 'strip' })),
    ).toBe(false);
  });

  it('forgets the side when the drag is cancelled over it', () => {
    const cancelled = tabDragging(overLeft, { type: 'cancelled' });

    expect(cancelled).toBe(TAB_IDLE);
    expect(overPlaceOf(cancelled)).toBeNull();
    expect(slidesBack(cancelled)).toBe(true);
  });

  it('starts a new drag after a placed one', () => {
    expect(tabDragging(placed, { type: 'started', dragged: OTHER })).toEqual({
      state: 'dragging',
      dragged: OTHER,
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
    expect(tabDragging(dragging, { type: 'started', dragged: OTHER })).toBe(
      dragging,
    );
    expect(tabDragging(overLeft, { type: 'moved', over: 'left' })).toBe(
      overLeft,
    );
  });
});
