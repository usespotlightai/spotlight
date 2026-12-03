export type SidebarPeek =
  | { readonly state: 'docked' }
  | { readonly state: 'peeking' }
  | { readonly state: 'pinned' }
  | { readonly state: 'leaving' };

export type SidebarPeekEvent =
  | { readonly type: 'peeked' }
  | { readonly type: 'pinned' }
  | { readonly type: 'unpeeked' }
  | { readonly type: 'settled' }
  | { readonly type: 'docked' };

export const PEEK_DOCKED: SidebarPeek = { state: 'docked' };

export const sidebarPeek = (
  peek: SidebarPeek,
  event: SidebarPeekEvent,
): SidebarPeek => {
  switch (event.type) {
    case 'peeked':
      return peek.state === 'docked' || peek.state === 'leaving'
        ? { state: 'peeking' }
        : peek;
    case 'pinned':
      return peek.state === 'pinned' ? peek : { state: 'pinned' };
    case 'unpeeked':
      return peek.state === 'peeking' || peek.state === 'pinned'
        ? { state: 'leaving' }
        : peek;
    case 'settled':
      return peek.state === 'leaving' ? PEEK_DOCKED : peek;
    case 'docked':
      return peek.state === 'docked' ? peek : PEEK_DOCKED;
  }
};

export const shownOver = (peek: SidebarPeek): boolean =>
  peek.state === 'peeking' || peek.state === 'pinned';

export const floats = (peek: SidebarPeek): boolean => peek.state !== 'docked';

export type PeekIn = {
  readonly narrow: boolean;
  readonly peek: SidebarPeek;
};

export type PeekInEvent = {
  readonly narrow: boolean;
  readonly event: SidebarPeekEvent;
};

export const peekIn = (held: PeekIn, narrow: boolean): SidebarPeek =>
  held.narrow === narrow ? held.peek : PEEK_DOCKED;

export const sidebarPeekIn = (
  held: PeekIn,
  { narrow, event }: PeekInEvent,
): PeekIn => {
  const peek = sidebarPeek(peekIn(held, narrow), event);

  return held.narrow === narrow && peek === held.peek ? held : { narrow, peek };
};
