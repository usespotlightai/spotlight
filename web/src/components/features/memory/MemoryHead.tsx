import { MEMORY_WIDE_CELL } from '@/components/features/memory/columns';
import { t } from '@/lib/i18n';
import type { MemoryDetailHeading } from '@/lib/memory';
import { cn } from '@/lib/utils';

type MemoryHeadProps = {
  columns: string;
  details: readonly MemoryDetailHeading[];
};

export function MemoryHead({ columns, details }: MemoryHeadProps) {
  return (
    <div
      className={cn(
        'grid h-8 items-center gap-3 px-3 text-muted-foreground text-xs',
        columns,
      )}
    >
      <span className="truncate">{t('memory.memoryHead.memory')}</span>
      <span className="hidden truncate @md/pane:block">
        {t('memory.memoryHead.key')}
      </span>
      {details.map((detail) => (
        <span
          key={detail.label}
          className={cn(
            'truncate',
            detail.numeric === true && 'text-right',
            MEMORY_WIDE_CELL,
          )}
        >
          {detail.label}
        </span>
      ))}
    </div>
  );
}
