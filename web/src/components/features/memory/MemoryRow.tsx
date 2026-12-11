import { type ReactNode, useState } from 'react';

import { MEMORY_KEY_CELL } from '@/components/features/memory/columns';
import { MemoryBodyCell } from '@/components/features/memory/MemoryBodyCell';
import { useRevealWhenOpened } from '@/hooks/useRevealWhenOpened';
import { useRowClick } from '@/hooks/useRowClick';
import { useRowExpansion } from '@/hooks/useRowExpansion';
import { cn } from '@/lib/utils';

type MemoryRowProps = {
  body: string;
  memoryKey: string;
  columns: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  footer?: ReactNode;
  children: (expanded: boolean) => ReactNode;
};

export function MemoryRow({
  body,
  memoryKey,
  columns,
  open,
  onOpenChange,
  footer,
  children,
}: MemoryRowProps) {
  const { row, expanded, clamped, closing, toggle } = useRowExpansion({
    open,
    onOpenChange,
  });
  const [seen, setSeen] = useState(open);
  const toggledHere = useRevealWhenOpened(row, open);

  if (open && !seen) {
    setSeen(true);
  }

  const flip = () => {
    toggledHere();
    toggle();
  };

  useRowClick(row, flip);

  return (
    <li
      ref={row}
      data-slot="memory-row"
      data-clamped={clamped || undefined}
      data-closing={closing || undefined}
      className="group/row cursor-pointer rounded-md bg-accent transition-colors data-clamped:bg-transparent data-clamped:hover:bg-accent"
    >
      <div
        className={cn(
          'relative grid min-h-9 items-start gap-3 rounded-md px-3 py-2 text-sm leading-5 @md/pane:group-data-clamped/row:h-9',
          columns,
        )}
      >
        <MemoryBodyCell body={body} expanded={expanded} onToggle={flip} />

        <span
          title={memoryKey}
          className={cn(
            'relative z-10 min-w-0 truncate text-muted-foreground text-sm leading-5',
            MEMORY_KEY_CELL,
          )}
        >
          {memoryKey}
        </span>

        {children(expanded)}
      </div>

      {seen && footer !== undefined && (
        <div className="relative z-10 flex flex-wrap items-center gap-2 px-3 pt-1 pb-3 text-sm group-data-clamped/row:hidden">
          {footer}
        </div>
      )}
    </li>
  );
}
