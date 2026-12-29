import {
  type QueryKeyWithDataTag,
  type UnusedSkipTokenOptions,
  queryOptions,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { taskKeys, tasksQuery } from '@/hooks/api/taskQueries';
import { type PagedList, usePagedList } from '@/hooks/api/usePagedList';
import { useTaskWrites } from '@/hooks/useTaskWrites';
import { listTasks, readTask, type TaskResponseDto } from '@/lib/api';
import { liveStaleTime, useLivePoll } from '@/lib/live';
import { required } from '@/lib/required';
import { addedTask, taskWithWrites, withWrites } from '@/lib/task-writes';

const POLL_MS = 5_000;

const SEARCHED_AT_MOST = 10;

type SearchedTasksKey = ReturnType<typeof taskKeys.searchedCompleted>;

type SearchedTasksQuery = UnusedSkipTokenOptions<
  TaskResponseDto[],
  Error,
  TaskResponseDto[],
  SearchedTasksKey
> &
  QueryKeyWithDataTag<SearchedTasksKey, TaskResponseDto[]>;

export const searchedCompletedTasksQuery = (
  teamId: string,
  search: string,
): SearchedTasksQuery =>
  queryOptions({
    queryKey: taskKeys.searchedCompleted(teamId, search),
    queryFn: async ({ signal }) => {
      const { data } = await listTasks({
        path: { teamId },
        query: { state: 'completed-station', search, limit: SEARCHED_AT_MOST },
        signal,
        throwOnError: true,
      });
      return data.items;
    },
  });

export function useTasks(
  teamId: string | undefined,
): UseQueryResult<TaskResponseDto[]> {
  const livePollMs = useLivePoll(POLL_MS);
  const writes = useTaskWrites(teamId);

  return useQuery({
    ...tasksQuery(teamId),
    select: (tasks) => withWrites(tasks, writes),
    refetchInterval: livePollMs,
    staleTime: liveStaleTime,
  });
}

export function useCompletedTasks(
  teamId: string | undefined,
  lineId: string | undefined,
  enabled: boolean,
): PagedList<TaskResponseDto> {
  const writes = useTaskWrites(teamId);
  const list = usePagedList({
    queryKey: taskKeys.completed(teamId, lineId),
    enabled: enabled && Boolean(teamId) && Boolean(lineId),
    keyOf: (task) => task.id,
    fetchPage: async (before?: string) => {
      const { data } = await listTasks({
        path: { teamId: required(teamId) },
        query: { state: 'completed-station', lineId, before },
        throwOnError: true,
      });
      return data;
    },
  });
  const deleted = new Set(
    writes.filter((each) => each.kind === 'delete').map((each) => each.taskId),
  );

  return {
    ...list,
    data: list.data
      ?.filter((task) => !deleted.has(task.id))
      .map((task) => taskWithWrites(task, writes)),
  };
}

export function useTask(
  teamId: string | undefined,
  taskId: string | undefined,
): UseQueryResult<TaskResponseDto> {
  const livePollMs = useLivePoll(POLL_MS);
  const writes = useTaskWrites(teamId);
  const added = addedTask(writes, taskId);
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: taskKeys.one(teamId, taskId),
    enabled: Boolean(teamId) && Boolean(taskId) && added === undefined,
    placeholderData: added,
    initialData: () =>
      queryClient
        .getQueryData<TaskResponseDto[]>(taskKeys.forTeam(teamId))
        ?.find((task) => task.id === taskId),
    initialDataUpdatedAt: () =>
      queryClient.getQueryState(taskKeys.forTeam(teamId))?.dataUpdatedAt,
    select: (task) => taskWithWrites(task, writes),
    refetchInterval: livePollMs,
    staleTime: liveStaleTime,
    queryFn: async () => {
      const { data } = await readTask({
        path: { teamId: required(teamId), taskId: required(taskId) },
        throwOnError: true,
      });
      return data;
    },
  });
}
