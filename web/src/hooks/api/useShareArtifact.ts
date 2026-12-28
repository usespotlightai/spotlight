import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { artifactKeys } from '@/hooks/api/useArtifacts';
import { shareArtifact } from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';

type ShareArtifactInput = {
  teamId: string;
  artifactId: string;
};

/** Shares an artifact with the team, for good. */
export function useShareArtifact(): UseMutationResult<
  void,
  Error,
  ShareArtifactInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (path: ShareArtifactInput) => {
      const { response } = await shareArtifact({ path, throwOnError: true });
      await refreshAfterWrite(queryClient, response, [artifactKeys.all]);
    },
  });
}
