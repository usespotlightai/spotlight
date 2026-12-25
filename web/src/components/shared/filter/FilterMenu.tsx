import { ListFilter } from 'lucide-react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const LOOKS = {
  regular: {
    empty: 'icon-md',
    filled: 'md',
    icon: 'size-3.5',
    popover: 'w-80 rounded-xl',
    rows: 'gap-1.5 px-4 py-3',
    footer: 'px-2 py-1.5',
    clear: 'md',
  },
  compact: {
    empty: 'icon-sm',
    filled: 'sm',
    icon: 'size-3',
    popover: 'w-64 rounded-lg',
    rows: 'gap-0.5 px-2.5 py-1.5',
    footer: 'px-1.5 py-1',
    clear: 'sm',
  },
} as const;

type Size = keyof typeof LOOKS;

type FilterMenuProps = {
  label: string;
  applied: number;
  onClear: () => void;
  compact?: boolean;
  triggerSize?: Size;
  children: ReactNode;
};

export function FilterMenu({
  label,
  applied,
  onClear,
  compact = false,
  triggerSize,
  children,
}: FilterMenuProps) {
  const look = LOOKS[compact ? 'compact' : 'regular'];
  const trigger = LOOKS[triggerSize ?? (compact ? 'compact' : 'regular')];
  const filled = applied > 0;

  return (
    <Popover>
      <PopoverTrigger
        aria-label={
          filled
            ? t('shared.filterMenu.labelAppliedApplied', { label, applied })
            : label
        }
        render={
          <Button
            variant="outline"
            size={filled ? trigger.filled : trigger.empty}
          />
        }
      >
        <ListFilter aria-hidden className={trigger.icon} />
        {filled && <span className="tabular-nums">{applied}</span>}
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={6}
        className={cn('p-0', look.popover)}
      >
        <div className={cn('flex flex-col', look.rows)}>{children}</div>

        {filled && (
          <div
            className={cn(
              'flex justify-end border-border border-t-[0.5px]',
              look.footer,
            )}
          >
            <Button
              variant="ghost"
              size={look.clear}
              className="text-muted-foreground"
              onClick={onClear}
            >
              {t('shared.filterMenu.clearFilters')}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
