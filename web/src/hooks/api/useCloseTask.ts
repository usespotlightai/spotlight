import { useQueryClient, type UseMutationResult } from '@tanstack/react-query';

import { inboxKeys } from '@/hooks/api/useInbox';
import { runNotesKeys } from '@/hooks/api/useRunNotes';
import { useTaskWrite } from '@/hooks/api/useTaskWrite';
import type { WriteResult } from '@/lib/write-queue';

type CloseTaskInput = {
  slug: string;
  teamId: string;
  lineId: string;
  taskId: string;
  revision: number;
  completedStationId: string;
};

export function useCloseTask(): UseMutationResult<
  WriteResult,
  Error,
  CloseTaskInput
> {
  const queryClient = useQueryClient();

  return useTaskWrite(
    ({
      teamId,
      lineId,
      taskId,
      revision,
      completedStationId,
    }: CloseTaskInput) => ({
      kind: 'move',
      teamId,
      lineId,
      taskId,
      revision,
      stationId: completedStationId,
      afterTaskId: null,
    }),
    {
      onSuccess: async (_result, { slug }) => {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: inboxKeys.forWorkspace(slug),
          }),
          queryClient.invalidateQueries({ queryKey: runNotesKeys.all }),
        ]);
      },
    },
  );
}
