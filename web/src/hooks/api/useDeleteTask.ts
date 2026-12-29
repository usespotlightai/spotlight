import type { UseMutationResult } from '@tanstack/react-query';

import { useTaskWrite } from '@/hooks/api/useTaskWrite';
import type { WriteResult } from '@/lib/write-queue';

type DeleteTaskInput = {
  teamId: string;
  taskId: string;
};

export function useDeleteTask(): UseMutationResult<
  WriteResult,
  Error,
  DeleteTaskInput
> {
  return useTaskWrite((input: DeleteTaskInput) => ({
    kind: 'delete',
    ...input,
  }));
}
