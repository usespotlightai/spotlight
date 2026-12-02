import { StationSectionSkeleton } from '@/components/features/board/column/StationSectionSkeleton';
import { TaskRowSkeleton } from '@/components/features/board/task/TaskRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { ScrollArea } from '@/components/ui/scroll-area';

export function BoardSkeleton() {
  return (
    <ScrollArea
      className="min-h-0 flex-1"
      contentClassName="min-h-full flex flex-col gap-0.5 py-1.5"
    >
      <LoadingStatus label="Loading the line" className="contents">
        <StationSectionSkeleton>
          <TaskRowSkeleton />
        </StationSectionSkeleton>
      </LoadingStatus>
    </ScrollArea>
  );
}
