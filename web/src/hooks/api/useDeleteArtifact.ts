import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { artifactKeys } from '@/hooks/api/useArtifacts';
import { deleteArtifact } from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';

type DeleteArtifactInput = {
  teamId: string;
  artifactId: string;
};

/** Deletes an artifact with all its versions. */
export function useDeleteArtifact(): UseMutationResult<
  void,
  Error,
  DeleteArtifactInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (path: DeleteArtifactInput) => {
      const { response } = await deleteArtifact({ path, throwOnError: true });
      await refreshAfterWrite(queryClient, response, [artifactKeys.all]);
    },
  });
}
