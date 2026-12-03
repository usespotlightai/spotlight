import { describe, expect, it } from 'vitest';

import {
  floats,
  PEEK_DOCKED,
  type PeekIn,
  peekIn,
  shownOver,
  sidebarPeek,
  type SidebarPeek,
  sidebarPeekIn,
} from '@/lib/sidebar-peek-machine';

const peeking: SidebarPeek = { state: 'peeking' };
const pinned: SidebarPeek = { state: 'pinned' };
const leaving: SidebarPeek = { state: 'leaving' };

describe('sidebarPeek', () => {
  it('peeks from docked and from leaving', () => {
    expect(sidebarPeek(PEEK_DOCKED, { type: 'peeked' })).toEqual(peeking);
    expect(sidebarPeek(leaving, { type: 'peeked' })).toEqual(peeking);
  });

  it('pins from every other state', () => {
    for (const peek of [PEEK_DOCKED, peeking, leaving]) {
      expect(sidebarPeek(peek, { type: 'pinned' })).toEqual(pinned);
    }
  });

  it('leaves a peek or a pin', () => {
    expect(sidebarPeek(peeking, { type: 'unpeeked' })).toEqual(leaving);
    expect(sidebarPeek(pinned, { type: 'unpeeked' })).toEqual(leaving);
  });

  it('docks once the leave settles', () => {
    expect(sidebarPeek(leaving, { type: 'settled' })).toBe(PEEK_DOCKED);
  });

  it('docks at once from every state', () => {
    for (const peek of [peeking, pinned, leaving]) {
      expect(sidebarPeek(peek, { type: 'docked' })).toBe(PEEK_DOCKED);
    }
  });

  it('refuses a peek over a pin or a peek', () => {
    expect(sidebarPeek(pinned, { type: 'peeked' })).toBe(pinned);
    expect(sidebarPeek(peeking, { type: 'peeked' })).toBe(peeking);
  });

  it('refuses to leave what is not shown', () => {
    expect(sidebarPeek(PEEK_DOCKED, { type: 'unpeeked' })).toBe(PEEK_DOCKED);
    expect(sidebarPeek(leaving, { type: 'unpeeked' })).toBe(leaving);
  });

  it('refuses a settle that is not a leave', () => {
    for (const peek of [PEEK_DOCKED, peeking, pinned]) {
      expect(sidebarPeek(peek, { type: 'settled' })).toBe(peek);
    }
  });

  it('refuses a second pin and a second dock', () => {
    expect(sidebarPeek(pinned, { type: 'pinned' })).toBe(pinned);
    expect(sidebarPeek(PEEK_DOCKED, { type: 'docked' })).toBe(PEEK_DOCKED);
  });

  it('floats the pane while it is shown or leaves', () => {
    expect([PEEK_DOCKED, peeking, pinned, leaving].map(floats)).toEqual([
      false,
      true,
      true,
      true,
    ]);
    expect([PEEK_DOCKED, peeking, pinned, leaving].map(shownOver)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
});

describe('sidebarPeekIn', () => {
  const pinnedWide: PeekIn = { narrow: false, peek: pinned };

  it('docks a peek made for the other viewport', () => {
    expect(peekIn(pinnedWide, false)).toBe(pinned);
    expect(peekIn(pinnedWide, true)).toBe(PEEK_DOCKED);
  });

  it('applies an event to the peek of the viewport it comes from', () => {
    expect(
      sidebarPeekIn(pinnedWide, { narrow: true, event: { type: 'peeked' } }),
    ).toEqual({ narrow: true, peek: peeking });
    expect(
      sidebarPeekIn(pinnedWide, { narrow: false, event: { type: 'peeked' } }),
    ).toBe(pinnedWide);
  });
});
