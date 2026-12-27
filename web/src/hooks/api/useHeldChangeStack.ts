import { useQuery } from '@tanstack/react-query';

import { changeStackKeys } from '@/hooks/api/useRunChangeStacks';
import { readChangeStack } from '@/lib/api';
import {
  type ChangeStack,
  type ChangeStacks,
  inProgress,
} from '@/lib/change-stack';
import { required } from '@/lib/required';

const POLL_MS = 5_000;

/**
 * The stack a person still reads after a newer one took its place in the task. The task no longer lists it, so it
 * is read by its own id for how the answers given on it are graded.
 */
export function useHeldChangeStack(
  teamId: string | undefined,
  held: ChangeStack | null,
): ChangeStack | null {
  const { data } = useQuery<ChangeStacks>({
    queryKey: changeStackKeys.held(held?.id),
    enabled: Boolean(teamId) && held !== null,
    initialData: held ? { stacks: [held] } : undefined,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    meta: { persist: false },
    refetchInterval: (query) =>
      query.state.data && inProgress(query.state.data.stacks) ? POLL_MS : false,
    queryFn: async () => {
      const { data: stack } = await readChangeStack({
        path: { teamId: required(teamId), stackId: required(held?.id) },
        throwOnError: true,
      });

      return { stacks: [stack] };
    },
  });

  return held && (data?.stacks.at(0) ?? held);
}
