import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { agentKeys } from '@/lib/agent-keys';
import {
  type NotebookResponseDto,
  restoreNotebook,
  reviseNotebook,
} from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';

type NotebookChange = {
  agentId: string;
  // The revision that the person saw.
  base: number;
} & (
  | { body: string; restore?: never }
  // The revision to go back to.
  | { restore: number; body?: never }
);

/** Saves a new revision of a notebook. It is refused when somebody saved another one first. */
export function useReviseNotebook(): UseMutationResult<
  NotebookResponseDto,
  Error,
  NotebookChange
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ agentId, base, body, restore }: NotebookChange) => {
      const { data, response } =
        restore === undefined
          ? await reviseNotebook({
              path: { agentId },
              body: { base, body },
              throwOnError: true,
            })
          : await restoreNotebook({
              path: { agentId, revision: restore },
              body: { base },
              throwOnError: true,
            });
      queryClient.setQueryData(agentKeys.notebook(agentId), data);
      void refreshAfterWrite(queryClient, response, [
        agentKeys.notebook(agentId),
      ]);
      return data;
    },
    onError: (_error, { agentId }) => {
      void queryClient.invalidateQueries({
        queryKey: agentKeys.notebook(agentId),
      });
    },
  });
}
