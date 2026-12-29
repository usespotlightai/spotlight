import {
  type QueryKeyWithDataTag,
  type UnusedSkipTokenOptions,
  queryOptions,
} from '@tanstack/react-query';

import type { TaskResponseDto } from '@/lib/api';
import { readBoard } from '@/lib/board-sync';
import { required } from '@/lib/required';

export const taskKeys = {
  all: ['tasks'] as const,
  forTeam: (teamId?: string) => ['tasks', teamId ?? null] as const,
  completed: (teamId?: string, lineId?: string) =>
    ['tasks', teamId ?? null, 'completed', lineId ?? null] as const,
  searchedCompleted: (teamId: string, search: string) =>
    ['tasks', teamId, 'completed', 'search', search] as const,
  one: (teamId?: string, taskId?: string) =>
    ['tasks', teamId ?? null, 'task', taskId ?? null] as const,
};

type TasksKey = ReturnType<typeof taskKeys.forTeam>;

type TasksQuery = UnusedSkipTokenOptions<
  TaskResponseDto[],
  Error,
  TaskResponseDto[],
  TasksKey
> &
  QueryKeyWithDataTag<TasksKey, TaskResponseDto[]>;

export const tasksQuery = (teamId: string | undefined): TasksQuery =>
  queryOptions({
    queryKey: taskKeys.forTeam(teamId),
    enabled: Boolean(teamId),
    queryFn: ({ client, signal }) =>
      readBoard(client, required(teamId), signal),
  });
