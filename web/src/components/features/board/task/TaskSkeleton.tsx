import { MoreHorizontal } from 'lucide-react';

import { StationIconSkeleton } from '@/components/features/board/column/StationIconSkeleton';
import {
  TASK_LAYOUT,
  TASK_PROPERTIES,
  TASK_PROPERTIES_HEADING,
} from '@/components/features/board/task/TaskLayout';
import { RunRowSkeleton } from '@/components/features/runs/RunRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { PropertySkeleton } from '@/components/shared/skeleton/PropertySkeleton';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { TrailSkeleton } from '@/components/shared/skeleton/TrailSkeleton';
import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { ScrollArea } from '@/components/ui/scroll-area';
import { t } from '@/lib/i18n';

const DESCRIPTION = ['w-full', 'w-11/12', 'w-4/5', 'w-3/5'];
const ACTIVITY = 3;

export function TaskSkeleton({
  known,
}: {
  known: readonly BreadcrumbSegment[];
}) {
  return (
    <LoadingStatus
      label={t('board.taskSkeleton.loadingTheTask')}
      className="flex min-h-0 flex-1 flex-col"
    >
      <PageHeader
        title={<TrailSkeleton known={known} />}
        heading={false}
        trailing={
          <span
            aria-hidden
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground"
          >
            <MoreHorizontal className="size-4" />
          </span>
        }
      />

      <ScrollArea className="min-h-0 flex-1" contentClassName="min-h-full">
        <div className={TASK_LAYOUT}>
          <div className="flex min-w-0 flex-col gap-3">
            <SkeletonLine className="w-2/5 font-semibold text-2xl leading-8 tracking-tight" />

            <div className="text-sm leading-6">
              {DESCRIPTION.map((width) => (
                <SkeletonLine key={width} className={width} />
              ))}
            </div>
          </div>

          <div className={TASK_PROPERTIES}>
            <section className="flex flex-col gap-1.5">
              <h2 className={TASK_PROPERTIES_HEADING}>
                {t('board.taskSkeleton.properties')}
              </h2>

              <PropertySkeleton lead={<StationIconSkeleton />} width="w-24" />

              <PropertySkeleton
                lead={<Skeleton className="size-4 rounded-full" />}
                width="w-20"
              />
            </section>
          </div>

          <div className="min-w-0 pt-4">
            <section className="flex flex-col gap-3 border-border border-t pt-6">
              <h2 className="font-semibold text-foreground text-sm">
                {t('board.taskSkeleton.activity')}
              </h2>

              <ul className="flex flex-col gap-0.5">
                {Array.from({ length: ACTIVITY }, (_, at) => (
                  <RunRowSkeleton key={at} />
                ))}
              </ul>
            </section>
          </div>
        </div>
      </ScrollArea>
    </LoadingStatus>
  );
}
