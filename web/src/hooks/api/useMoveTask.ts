import type { UseMutationResult } from '@tanstack/react-query';

import { useTaskWrite } from '@/hooks/api/useTaskWrite';
import type { WriteResult } from '@/lib/write-queue';

type MoveTaskInput = {
  teamId: string;
  lineId: string;
  taskId: string;
  revision: number;
  stationId: string;
  afterTaskId: string | null;
  reason?: string;
};

export function useMoveTask(): UseMutationResult<
  WriteResult,
  Error,
  MoveTaskInput
> {
  return useTaskWrite((input: MoveTaskInput) => ({ kind: 'move', ...input }));
}
