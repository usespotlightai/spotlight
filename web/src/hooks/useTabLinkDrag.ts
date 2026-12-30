import { useDraggable } from '@dnd-kit/core';
import { type HTMLAttributes, useId } from 'react';

import { type TabLink, tabLinkData, tabPathAttribute } from '@/lib/app-tabs';

type TabLinkDrag = {
  // For what holds the link and moves with it.
  holder: { ref: (node: HTMLElement | null) => void } & Pick<
    HTMLAttributes<HTMLElement>,
    'onPointerDown'
  >;
  // For the link itself.
  link: { draggable?: false } & ReturnType<typeof tabPathAttribute>;
};

/** Lets a link be dragged to the tabs, or beside what is open. Without a tab, it stays a plain link. */
export function useTabLinkDrag(tab: TabLink | undefined): TabLinkDrag {
  const { setNodeRef, listeners } = useDraggable({
    id: `link:${useId()}`,
    data: tab && tabLinkData(tab),
    disabled: tab === undefined,
  });

  return {
    holder: { ref: setNodeRef, ...listeners },
    // The browser would drag its address instead.
    link: tab ? { draggable: false, ...tabPathAttribute(tab.path) } : {},
  };
}
