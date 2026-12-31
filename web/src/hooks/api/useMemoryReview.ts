import {
  queryOptions,
  useQueries,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import { readMemoryReview, type MemoryReviewResponseDto } from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';

export const memoryReviewKeys = {
  // A chat run can propose on several tasks.
  forRun: ({ taskId, runId }: Pick<MemoryReviewOf, 'taskId' | 'runId'>) =>
    ['memories', 'task', taskId ?? null, 'run', runId ?? null] as const,
};

type MemoryReviewOf = {
  teamId?: string;
  taskId?: string;
  runId?: string;
};

const memoryReview = ({ teamId, taskId, runId }: MemoryReviewOf) =>
  queryOptions({
    queryKey: memoryReviewKeys.forRun({ taskId, runId }),
    enabled: nonEmpty(teamId) && nonEmpty(taskId) && nonEmpty(runId),
    queryFn: async () => {
      const { data } = await readMemoryReview({
        path: {
          teamId: required(teamId),
          taskId: required(taskId),
          runId: required(runId),
        },
        throwOnError: true,
      });
      return data;
    },
  });

export function useMemoryReview(
  of: MemoryReviewOf,
): UseQueryResult<MemoryReviewResponseDto> {
  return useQuery(memoryReview(of));
}

export function useMemoryReviews(
  teamId: string,
  taskId: string,
  runIds: readonly string[],
): UseQueryResult<MemoryReviewResponseDto>[] {
  return useQueries({
    queries: runIds.map((runId) => memoryReview({ teamId, taskId, runId })),
  });
}
