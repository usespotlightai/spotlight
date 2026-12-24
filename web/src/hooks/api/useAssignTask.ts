import type { UseMutationResult } from '@tanstack/react-query';

import { useTaskWrite } from '@/hooks/api/useTaskWrite';
import type { Person } from '@/lib/person';
import type { WriteResult } from '@/lib/write-queue';

type AssignTaskInput = {
  teamId: string;
  taskId: string;
  assignee: Person | null;
  was: string | null;
};

export function useAssignTask(): UseMutationResult<
  WriteResult,
  Error,
  AssignTaskInput
> {
  return useTaskWrite((input: AssignTaskInput) => ({
    kind: 'assign',
    ...input,
  }));
}
