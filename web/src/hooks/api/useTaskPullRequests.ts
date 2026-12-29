import {
  keepPreviousData,
  queryOptions,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import {
  type BoardPullRequestResponseDto,
  listBoardPullRequests,
  listTaskPullRequests,
  type TaskPullRequestResponseDto,
} from '@/lib/api';
import { useLivePoll } from '@/lib/live';
import { required } from '@/lib/required';
import type { Task } from '@/lib/task';

const taskPullRequestKeys = {
  forTask: (taskId?: string) =>
    ['pull-requests', 'task', taskId ?? null] as const,
  forBoard: (teamId: string | undefined, linked: readonly string[]) =>
    ['pull-requests', 'board', teamId ?? null, linked] as const,
};

const POLL_MS = 30_000;

export const taskPullRequestsQuery = (
  teamId: string | undefined,
  taskId: string | null | undefined,
): SharedQuery<
  TaskPullRequestResponseDto[],
  ReturnType<typeof taskPullRequestKeys.forTask>
> =>
  queryOptions({
    queryKey: taskPullRequestKeys.forTask(taskId ?? undefined),
    enabled: Boolean(teamId) && Boolean(taskId),
    queryFn: async () => {
      const { data } = await listTaskPullRequests({
        path: { teamId: required(teamId), taskId: required(taskId) },
        throwOnError: true,
      });
      return data;
    },
  });

export function useTaskPullRequests(
  teamId: string | undefined,
  taskId: string | null | undefined,
): UseQueryResult<TaskPullRequestResponseDto[]> {
  const livePollMs = useLivePoll(POLL_MS);

  return useQuery({
    ...taskPullRequestsQuery(teamId, taskId),
    refetchInterval: livePollMs,
  });
}

const NONE: ReadonlyMap<string, readonly TaskPullRequestResponseDto[]> =
  new Map();

const byTask = (
  pullRequests: readonly BoardPullRequestResponseDto[],
): ReadonlyMap<string, readonly TaskPullRequestResponseDto[]> => {
  const grouped = new Map<string, TaskPullRequestResponseDto[]>();

  for (const each of pullRequests) {
    grouped.set(each.taskId, [...(grouped.get(each.taskId) ?? []), each]);
  }

  return grouped;
};

export function useBoardPullRequests(
  teamId: string | undefined,
  tasks: readonly Pick<Task, 'pullRequests'>[],
): ReadonlyMap<string, readonly TaskPullRequestResponseDto[]> {
  const livePollMs = useLivePoll(POLL_MS);
  const linked = tasks.flatMap((task) => task.pullRequests).toSorted();

  const { data } = useQuery({
    queryKey: taskPullRequestKeys.forBoard(teamId, linked),
    enabled: Boolean(teamId) && linked.length > 0,
    refetchInterval: livePollMs,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data: found } = await listBoardPullRequests({
        path: { teamId: required(teamId) },
        throwOnError: true,
      });
      return found;
    },
    select: byTask,
  });

  return data ?? NONE;
}
