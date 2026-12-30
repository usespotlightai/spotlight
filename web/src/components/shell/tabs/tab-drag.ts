import type { UniqueIdentifier } from '@dnd-kit/core';
import { createContext } from 'react';

import type { SplitSide, TabLink } from '@/lib/app-tabs';
import type { DropPlace } from '@/lib/tab-drag-machine';

const ZONE_PREFIX = 'split-zone:';

export const STRIP_ID = 'tab-strip';

export const zoneId = (side: SplitSide): string => `${ZONE_PREFIX}${side}`;

export const sideOf = (id: UniqueIdentifier): SplitSide | null => {
  const text = String(id);

  if (text === zoneId('left')) {
    return 'left';
  }

  return text === zoneId('right') ? 'right' : null;
};

export const placeOf = (id: UniqueIdentifier): DropPlace | null =>
  id === STRIP_ID ? 'strip' : sideOf(id);

type TabDragState = {
  readonly dragging: boolean;
  readonly over: DropPlace | null;
  readonly accepts: (side: SplitSide) => boolean;
  // The link that the strip would open, while it is over it.
  readonly arriving: TabLink | null;
};

export const TabDragContext = createContext<TabDragState>({
  dragging: false,
  over: null,
  accepts: () => false,
  arriving: null,
});
