import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { inboxKeys } from '@/hooks/api/useInbox';
import { teamRunKeys } from '@/hooks/api/useTeamRuns';
import { retryHeldHarnesses } from '@/lib/api';

// Lets a held harness start its next run, once the credential is fixed or moved to another account (R11-P3-14, R11-P3-91); the waits it lifts show on the inbox, chats and runs.
export function useRetryHeldHarnesses(
  slug: string,
  harness: string,
): UseMutationResult<void, Error, void> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      await retryHeldHarnesses({
        path: { slug },
        body: { harness },
        throwOnError: true,
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: inboxKeys.forWorkspace(slug),
        }),
        queryClient.invalidateQueries({ queryKey: chatKeys.all }),
        queryClient.invalidateQueries({ queryKey: teamRunKeys.all }),
      ]);
    },
  });
}
