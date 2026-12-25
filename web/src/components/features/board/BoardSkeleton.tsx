import { StationSectionSkeleton } from '@/components/features/board/column/StationSectionSkeleton';
import { TaskRowSkeleton } from '@/components/features/board/task/TaskRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { ScrollArea } from '@/components/ui/scroll-area';
import { t } from '@/lib/i18n';

export function BoardSkeleton() {
  return (
    <ScrollArea
      className="min-h-0 flex-1"
      contentClassName="min-h-full flex flex-col gap-0.5 py-1.5"
    >
      <LoadingStatus
        label={t('board.boardSkeleton.loadingTheLine')}
        className="contents"
      >
        <StationSectionSkeleton>
          <TaskRowSkeleton />
        </StationSectionSkeleton>
      </LoadingStatus>
    </ScrollArea>
  );
}
