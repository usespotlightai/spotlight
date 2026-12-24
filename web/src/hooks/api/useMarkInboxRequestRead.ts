import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { readOfPart } from '@/hooks/api/inboxReads';
import { inboxKeys } from '@/hooks/api/useInbox';
import { markInboxRequestRead } from '@/lib/api';
import { type SendResult, sentOrKept } from '@/lib/saved-inbox-writes';

type MarkInboxRequestReadInput = {
  slug: string;
  requestId: string;
};

export function useMarkInboxRequestRead(): UseMutationResult<
  SendResult,
  Error,
  MarkInboxRequestReadInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    meta: { quiet: true },
    mutationFn: ({ slug, requestId }: MarkInboxRequestReadInput) =>
      sentOrKept(
        queryClient,
        readOfPart(queryClient, slug, { id: requestId, request: true }),
        async (sender) => {
          await markInboxRequestRead({
            ...sender,
            path: { slug, requestId },
            throwOnError: true,
          });
        },
      ),

    onSuccess: (_read, { slug }) =>
      queryClient.invalidateQueries({
        queryKey: inboxKeys.forWorkspace(slug),
      }),
  });
}
