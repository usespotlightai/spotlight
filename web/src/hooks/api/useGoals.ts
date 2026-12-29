import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { type GoalResponseDto, listGoals, readGoal } from '@/lib/api';
import { notFound } from '@/lib/error';
import { useLivePoll } from '@/lib/live';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';

const POLL_MS = 10_000;

export const goalKeys = {
  all: ['goals'] as const,
  ofTeam: (teamId: string | undefined) => ['goals', teamId ?? null] as const,
  one: (goalId: string) => ['goals', 'one', goalId] as const,
};

/** The goals of a team, newest first. */
export function useGoals(
  teamId: string | undefined,
): UseQueryResult<GoalResponseDto[]> {
  const pollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: goalKeys.ofTeam(teamId),
    enabled: nonEmpty(teamId),
    refetchInterval: pollMs,
    queryFn: async ({ signal }) => {
      const { data } = await listGoals({
        path: { teamId: required(teamId) },
        signal,
        throwOnError: true,
      });
      return data;
    },
  });
}

/** One goal, or null where there is none that the caller can see. */
export function useGoal(
  teamId: string,
  goalId: string,
): UseQueryResult<GoalResponseDto | null> {
  const pollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: goalKeys.one(goalId),
    refetchInterval: pollMs,
    queryFn: async ({ signal }) => {
      try {
        const { data } = await readGoal({
          path: { teamId, goalId },
          signal,
          throwOnError: true,
        });
        return data;
      } catch (thrown) {
        if (notFound(thrown)) {
          return null;
        }
        throw thrown;
      }
    },
  });
}
