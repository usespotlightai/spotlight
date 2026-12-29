import {
  useMutation,
  useQueryClient,
  type UseMutationOptions,
  type UseMutationResult,
} from '@tanstack/react-query';

import { savedTaskWrites } from '@/lib/saved-task-writes';
import type { NewTaskWrite } from '@/lib/task-writes';
import type { WriteResult } from '@/lib/write-queue';

export function useTaskWrite<Input>(
  writeOf: (input: Input) => NewTaskWrite,
  options: Pick<
    UseMutationOptions<WriteResult, Error, Input>,
    'meta' | 'onSuccess'
  > = {},
): UseMutationResult<WriteResult, Error, Input> {
  const queryClient = useQueryClient();

  return useMutation({
    ...options,
    // The queue decides what waits for the network, so the mutation must run without one.
    networkMode: 'always',
    mutationFn: (input: Input) =>
      savedTaskWrites(queryClient).write(writeOf(input)),
  });
}
