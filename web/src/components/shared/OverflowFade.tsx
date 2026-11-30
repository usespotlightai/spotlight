import { type ReactNode, useRef } from 'react';

import { ScrollArea, VERTICAL_EDGE_FADE } from '@/components/ui/scroll-area';
import { useOverflows } from '@/hooks/useOverflows';
import { cn } from '@/lib/utils';

type OverflowFadeProps = {
  className?: string;
  slot?: string;
  children: ReactNode;
};

export function OverflowFade({ className, slot, children }: OverflowFadeProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const scrolls = useOverflows(scroller, true);

  return (
    <div className="min-w-0">
      <ScrollArea
        viewportRef={scroller}
        data-slot={slot}
        className={cn('-mr-3', className)}
        viewportClassName={cn(
          VERTICAL_EDGE_FADE,
          scrolls && 'overscroll-contain',
        )}
        contentClassName="pr-3"
      >
        {children}
      </ScrollArea>
    </div>
  );
}
