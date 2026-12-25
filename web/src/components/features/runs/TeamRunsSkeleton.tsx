import { ChevronDown } from 'lucide-react';

import { RunRowSkeleton } from '@/components/features/runs/RunRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { Disclosure } from '@/components/shell/layout/Disclosure';
import { ScrollArea } from '@/components/ui/scroll-area';
import { t } from '@/lib/i18n';

export function TeamRunsSkeleton() {
  return (
    <ScrollArea
      className="min-h-0 flex-1"
      contentClassName="min-h-full flex flex-col gap-0.5 pb-1.5"
    >
      <LoadingStatus
        label={t('runs.teamRunsSkeleton.loadingTheRuns')}
        className="contents"
      >
        <section className="flex flex-col pt-1.5">
          <span className="mx-1.5 flex h-9 items-center gap-2 rounded-md bg-accent px-3 font-medium text-foreground text-xs">
            <ChevronDown className="size-3 shrink-0" aria-hidden />
            <SkeletonLine className="w-8" />
            <SkeletonLine className="w-2" />
          </span>

          <Disclosure open className="px-1.5">
            <RunRowSkeleton gutter />
          </Disclosure>
        </section>
      </LoadingStatus>
    </ScrollArea>
  );
}
