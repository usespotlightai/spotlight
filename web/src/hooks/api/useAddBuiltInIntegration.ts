import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { builtInIntegrationKeys } from '@/hooks/api/useBuiltInIntegrations';
import { configurationKeys } from '@/hooks/api/useConfiguration';
import { addBuiltInIntegration } from '@/lib/api';

/** Adds a built-in integration to a team. It still has to be connected. */
export function useAddBuiltInIntegration(
  teamId: string,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (integration: string) => {
      await addBuiltInIntegration({
        path: { teamId, integration },
        throwOnError: true,
      });
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: configurationKeys.forTeam(teamId),
        }),
        queryClient.invalidateQueries({
          queryKey: builtInIntegrationKeys.forTeam(teamId),
        }),
      ]).then(() => undefined),
  });
}
