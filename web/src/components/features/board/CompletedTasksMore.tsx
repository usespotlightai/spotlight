import { TaskRowSkeleton } from '@/components/features/board/task/TaskRowSkeleton';
import { ShowMore } from '@/components/shared/ShowMore';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import type { PagedList } from '@/hooks/api/usePagedList';
import { t } from '@/lib/i18n';

type CompletedTasksMoreProps = {
  list: PagedList<unknown>;
};

export function CompletedTasksMore({ list }: CompletedTasksMoreProps) {
  return (
    <ShowMore
      list={list}
      what={t('board.completedTasksMore.theCompletedTasks')}
      skeleton={
        <LoadingStatus
          label={t('board.completedTasksMore.loadingTheCompletedTasks')}
        >
          <ol>
            <TaskRowSkeleton />
          </ol>
        </LoadingStatus>
      }
    />
  );
}
