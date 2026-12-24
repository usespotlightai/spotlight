import type { UseMutationResult } from '@tanstack/react-query';

import { useTaskWrite } from '@/hooks/api/useTaskWrite';
import type { LinkedTaskResponseDto } from '@/lib/api';
import type { WriteResult } from '@/lib/write-queue';

type BlockTaskInput = {
  teamId: string;
  taskId: string;
  blockedBy: readonly LinkedTaskResponseDto[];
  was: readonly string[];
};

export function useBlockTask(): UseMutationResult<
  WriteResult,
  Error,
  BlockTaskInput
> {
  return useTaskWrite((input: BlockTaskInput) => ({ kind: 'block', ...input }));
}
