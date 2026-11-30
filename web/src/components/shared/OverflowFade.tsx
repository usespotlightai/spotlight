import { type ReactNode, useRef } from 'react';

import { ScrollArea } from '@/components/ui/scroll-area';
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
        viewportClassName={
          scrolls
            ? 'overscroll-contain [mask-image:linear-gradient(to_bottom,black_calc(100%-3rem),transparent)]'
            : undefined
        }
        contentClassName={cn('pr-3', scrolls && 'pb-12')}
      >
        {children}
      </ScrollArea>
    </div>
  );
}
