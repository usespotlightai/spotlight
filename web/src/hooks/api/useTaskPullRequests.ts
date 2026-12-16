import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  listBoardPullRequests,
  listTaskPullRequests,
  type TaskPullRequestResponseDto,
} from '@/lib/api';
import { useLivePoll } from '@/lib/live';
import { required } from '@/lib/required';

const taskPullRequestKeys = {
  forTask: (taskId?: string) =>
    ['pull-requests', 'task', taskId ?? null] as const,
  forBoard: (teamId?: string) =>
    ['pull-requests', 'board', teamId ?? null] as const,
};

const POLL_MS = 30_000;

export function useTaskPullRequests(
  teamId: string | undefined,
  taskId: string | null | undefined,
): UseQueryResult<TaskPullRequestResponseDto[]> {
  const livePollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: taskPullRequestKeys.forTask(taskId ?? undefined),
    enabled: Boolean(teamId) && Boolean(taskId),
    refetchInterval: livePollMs,
    queryFn: async () => {
      const { data } = await listTaskPullRequests({
        path: { teamId: required(teamId), taskId: required(taskId) },
        throwOnError: true,
      });
      return data;
    },
  });
}

export function useBoardTaskPullRequests(
  teamId: string | undefined,
  task: { id: string; pullRequests: readonly string[] },
): UseQueryResult<TaskPullRequestResponseDto[]> {
  const livePollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: taskPullRequestKeys.forBoard(teamId),
    enabled: Boolean(teamId) && task.pullRequests.length > 0,
    refetchInterval: livePollMs,
    queryFn: async () => {
      const { data } = await listBoardPullRequests({
        path: { teamId: required(teamId) },
        throwOnError: true,
      });
      return data;
    },
    select: (all) => all.filter((each) => each.taskId === task.id),
  });
}
