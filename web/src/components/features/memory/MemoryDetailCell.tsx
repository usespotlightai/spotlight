import type { ReactNode } from 'react';

import { MEMORY_DETAIL_CELL } from '@/components/features/memory/columns';
import { MemoryCellLabel } from '@/components/features/memory/MemoryCellLabel';
import { cn } from '@/lib/utils';

type MemoryDetailCellProps = {
  label: string;
  numeric?: boolean;
  children: ReactNode;
};

export function MemoryDetailCell({
  label,
  numeric = false,
  children,
}: MemoryDetailCellProps) {
  return (
    <span
      className={cn(
        'flex min-w-0 flex-col text-muted-foreground text-sm leading-5',
        numeric && 'tabular-nums @4xl/pane:text-right',
        MEMORY_DETAIL_CELL,
      )}
    >
      <MemoryCellLabel>{label}</MemoryCellLabel>
      {children}
    </span>
  );
}
