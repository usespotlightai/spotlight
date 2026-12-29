import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { readOfPart } from '@/hooks/api/inboxReads';
import { inboxKeys } from '@/hooks/api/useInbox';
import { markInboxItemRead } from '@/lib/api';
import { type SendResult, sentOrKept } from '@/lib/saved-inbox-writes';

type MarkInboxItemReadInput = {
  slug: string;
  itemId: string;
};

export function useMarkInboxItemRead(): UseMutationResult<
  SendResult,
  Error,
  MarkInboxItemReadInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    meta: { quiet: true },
    mutationFn: ({ slug, itemId }: MarkInboxItemReadInput) =>
      sentOrKept(
        queryClient,
        readOfPart(queryClient, slug, { id: itemId, request: false }),
        async (sender) => {
          await markInboxItemRead({
            ...sender,
            path: { slug, itemId },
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
