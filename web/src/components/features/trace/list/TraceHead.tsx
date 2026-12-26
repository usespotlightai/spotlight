import {
  TRACE_COLUMNS,
  TRACE_HEAD_CELL as CELL,
} from '@/components/features/trace/list/columns';
import { TABLE_HEAD } from '@/components/shared/table-rows';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function TraceHead() {
  return (
    <div className={cn(TABLE_HEAD, TRACE_COLUMNS, 'h-8 py-0 @2xl/pane:h-8')}>
      <span aria-hidden className={CELL.select} />
      <span className={cn('truncate', CELL.started)}>
        {t('trace.traceHead.started')}
      </span>
      <span className={cn('truncate', CELL.stations)}>
        {t('trace.traceHead.stations')}
      </span>
      <span className={cn('truncate', CELL.task)}>
        {t('trace.traceHead.task')}
      </span>
      <span className={cn('truncate', CELL.detail)}>
        {t('trace.traceHead.input')}
      </span>
      <span className={cn('truncate', CELL.detail)}>
        {t('trace.traceHead.output')}
      </span>
      <span className={cn('truncate text-right', CELL.errors)}>
        {t('trace.traceHead.errors')}
      </span>
      <span className={cn('truncate text-right', CELL.duration)}>
        {t('trace.traceHead.duration')}
      </span>
      <span className={cn('truncate text-right', CELL.cost)}>
        {t('trace.traceHead.cost')}
      </span>
    </div>
  );
}
