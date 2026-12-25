import type { ReactNode } from 'react';

import { ExpandChevron } from '@/components/shared/ExpandChevron';
import {
  OUTER_DIVIDER,
  OUTER_GUIDE,
  OUTER_INDENT,
} from '@/components/shared/nested-table/nested-rows';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type NestedGroupRowProps = {
  label: string;
  open: boolean;
  depth: 0 | 1;
  onToggle?: () => void;
  cells?: ReactNode;
  spans?: string;
  children: ReactNode;
};

export function NestedGroupRow({
  label,
  open,
  depth,
  onToggle,
  cells,
  spans = '@4xl:col-span-1 @lg:group-data-compact/nested:col-span-1',
  children,
}: NestedGroupRowProps) {
  const celled = Boolean(cells);
  const named = (
    <>
      {onToggle ? (
        <button
          type="button"
          aria-expanded={open}
          aria-label={
            open
              ? t('shared.nestedGroupRow.collapseLabel', { label })
              : t('shared.nestedGroupRow.expandLabel', { label })
          }
          onClick={onToggle}
          className="relative flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
        >
          <ExpandChevron open={open} />
        </button>
      ) : (
        <span aria-hidden className="size-4 shrink-0" />
      )}
      <div className="min-w-0 flex-1">{children}</div>
    </>
  );

  return (
    <li
      data-slot="nested-group"
      className={cn(
        'relative col-span-full min-h-9 min-w-0 items-center py-2 pr-2',
        celled
          ? 'grid grid-cols-2 gap-x-6 gap-y-1 @4xl:grid-cols-subgrid @lg:group-data-compact/nested:grid-cols-subgrid'
          : 'flex gap-1.5',
        depth === 0
          ? 'border-border border-t bg-background/60 pl-2 first:border-t-0'
          : cn(OUTER_INDENT, OUTER_GUIDE, OUTER_DIVIDER),
      )}
    >
      {celled ? (
        <>
          <div
            className={cn(
              'col-span-full flex min-w-0 items-center gap-1.5',
              spans,
            )}
          >
            {named}
          </div>
          {cells}
        </>
      ) : (
        named
      )}
    </li>
  );
}
