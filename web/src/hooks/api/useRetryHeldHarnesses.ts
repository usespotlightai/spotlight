import { useMutation, type UseMutationResult } from '@tanstack/react-query';

import { retryHeldHarnesses } from '@/lib/api';

// Lets the harnesses held for a rejected credential start their next run, once the credential is fixed (R11-P3-14).
export function useRetryHeldHarnesses(
  slug: string,
): UseMutationResult<void, Error, void> {
  return useMutation({
    mutationFn: async () => {
      await retryHeldHarnesses({ path: { slug }, throwOnError: true });
    },
  });
}
