import { TaskRowSkeleton } from '@/components/features/board/task/TaskRowSkeleton';
import { ShowMore } from '@/components/shared/ShowMore';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import type { PagedList } from '@/hooks/api/usePagedList';

type CompletedTasksMoreProps = {
  list: PagedList<unknown>;
};

export function CompletedTasksMore({ list }: CompletedTasksMoreProps) {
  return (
    <ShowMore
      list={list}
      what="The completed tasks"
      skeleton={
        <LoadingStatus label="Loading the completed tasks">
          <ol>
            <TaskRowSkeleton />
          </ol>
        </LoadingStatus>
      }
    />
  );
}
