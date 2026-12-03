import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { canaryKeys } from '@/hooks/api/useCanaries';
import { stopCanary } from '@/lib/api';

type StopCanaryInput = { teamId: string; canaryId: string };

export function useStopCanary(): UseMutationResult<
  void,
  Error,
  StopCanaryInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, canaryId }: StopCanaryInput) => {
      await stopCanary({ path: { teamId, canaryId }, throwOnError: true });
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: canaryKeys.all }),
  });
}
