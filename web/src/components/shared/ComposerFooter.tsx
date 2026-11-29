import { type ReactNode, useRef } from 'react';

import { THREAD_GUTTER } from '@/components/shared/thread-column';
import { useTextBarTop } from '@/hooks/useTextBarTop';
import { cn } from '@/lib/utils';

const FADE = '2.5rem';

export function ComposerFooter({ children }: { children: ReactNode }) {
  const footer = useRef<HTMLDivElement>(null);
  const textBarTop = useTextBarTop(footer);

  return (
    <div ref={footer} className="relative isolate shrink-0">
      <div
        aria-hidden
        className="pointer-events-none absolute right-(--scrollbar-size) bottom-0 left-0 -z-10"
        style={{
          top: `calc(${textBarTop}px - ${FADE})`,
          background: `linear-gradient(to bottom, transparent, var(--color-surface) ${FADE})`,
        }}
      />

      <div className={cn('mx-auto w-full max-w-3xl pt-2 pb-1', THREAD_GUTTER)}>
        <div className="-mx-3">{children}</div>
      </div>
    </div>
  );
}
