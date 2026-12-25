import { TraceHead } from '@/components/features/trace/list/TraceHead';
import { TraceLegend } from '@/components/features/trace/list/TraceLegend';
import { TraceRowSkeleton } from '@/components/features/trace/list/TraceRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { ScrollArea } from '@/components/ui/scroll-area';
import { t } from '@/lib/i18n';

export function TraceListSkeleton() {
  return (
    <LoadingStatus
      label={t('trace.traceListSkeleton.loadingTheTraces')}
      className="relative flex min-h-0 flex-1 flex-col"
    >
      <div className="px-2 pt-2 pb-1">
        <TraceLegend />
        <Skeleton className="mx-2 h-45 rounded-md" />
      </div>

      <ScrollArea
        className="min-h-0 flex-1"
        contentClassName="min-h-full px-1.5 pb-1.5"
      >
        <TraceHead />

        <ul className="flex flex-col">
          <TraceRowSkeleton />
        </ul>
      </ScrollArea>
    </LoadingStatus>
  );
}
