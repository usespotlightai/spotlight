import { CircleAlert } from 'lucide-react';

import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function TraceErrorCount({
  errors,
  className,
}: {
  errors: number;
  className?: string;
}) {
  if (errors === 0) {
    return null;
  }

  const label = t('trace.traceErrorCount.errorCount', { count: errors });

  return (
    <span
      className={cn(
        'flex shrink-0 items-center gap-0.5 text-destructive text-xs tabular-nums',
        className,
      )}
      title={label}
      aria-label={label}
    >
      <CircleAlert className="size-3 shrink-0" />
      {errors}
    </span>
  );
}
