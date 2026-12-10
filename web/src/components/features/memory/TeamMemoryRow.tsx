import { useState } from 'react';

import {
  MEMORY_COLUMNS,
  MEMORY_DETAIL_CELL,
  MEMORY_KEY_CELL,
} from '@/components/features/memory/columns';
import { GitHubFileLink } from '@/components/features/memory/GitHubFileLink';
import { MemoryBodyCell } from '@/components/features/memory/MemoryBodyCell';
import { MemoryCellLabel } from '@/components/features/memory/MemoryCellLabel';
import { MemoryPlace } from '@/components/features/memory/MemoryPlace';
import { useRevealWhenOpened } from '@/hooks/useRevealWhenOpened';
import { useRowClick } from '@/hooks/useRowClick';
import { useRowExpansion } from '@/hooks/useRowExpansion';
import type { LineResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { type Memory, memoryFileUrl, placeTreeOf } from '@/lib/memory';
import { cn } from '@/lib/utils';

type TeamMemoryRowProps = {
  memory: Memory;
  lines: readonly LineResponseDto[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function TeamMemoryRow({
  memory,
  lines,
  open,
  onOpenChange,
}: TeamMemoryRowProps) {
  const { row, expanded, clamped, closing, toggle } = useRowExpansion({
    open,
    onOpenChange,
  });
  const [seen, setSeen] = useState(open);
  const toggledHere = useRevealWhenOpened(row, open);
  const edit = memoryFileUrl(memory, 'edit');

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
      data-slot="team-memory"
      data-clamped={clamped || undefined}
      data-closing={closing || undefined}
      className="group/row cursor-pointer rounded-md bg-accent transition-colors data-clamped:bg-transparent data-clamped:hover:bg-accent"
    >
      <div
        className={cn(
          'relative grid min-h-9 items-start gap-3 rounded-md px-3 py-2 text-sm leading-5 @md/pane:group-data-clamped/row:h-9',
          MEMORY_COLUMNS,
        )}
      >
        <MemoryBodyCell
          body={memory.body}
          expanded={expanded}
          onToggle={flip}
        />

        <span
          title={memory.key}
          className={cn(
            'relative z-10 min-w-0 truncate text-muted-foreground text-sm leading-5',
            MEMORY_KEY_CELL,
          )}
        >
          {memory.key}
        </span>

        <span
          className={cn(
            'relative z-10 flex min-w-0 flex-col group-data-clamped/row:pointer-events-none',
            MEMORY_DETAIL_CELL,
          )}
        >
          <MemoryCellLabel>Applies to</MemoryCellLabel>
          <MemoryPlace tree={placeTreeOf(memory, lines)} open={expanded} />
        </span>

        <span
          className={cn(
            'flex min-w-0 flex-col text-muted-foreground text-sm leading-5',
            MEMORY_DETAIL_CELL,
          )}
        >
          <MemoryCellLabel>Since</MemoryCellLabel>
          <time dateTime={memory.stoodFrom} className="truncate">
            {formatDate(new Date(memory.stoodFrom), {
              month: 'short',
              day: 'numeric',
            })}
          </time>
        </span>

        <span
          className={cn(
            'flex min-w-0 flex-col text-muted-foreground text-sm leading-5 tabular-nums @4xl/pane:text-right',
            MEMORY_DETAIL_CELL,
          )}
        >
          <MemoryCellLabel>Runs</MemoryCellLabel>
          <span className="truncate">{memory.runs}</span>
        </span>
      </div>

      {seen && edit !== null && (
        <div className="relative z-10 flex flex-wrap items-center gap-2 px-3 pt-1 pb-3 text-sm group-data-clamped/row:hidden">
          <GitHubFileLink href={edit}>Edit on GitHub</GitHubFileLink>
        </div>
      )}
    </li>
  );
}
