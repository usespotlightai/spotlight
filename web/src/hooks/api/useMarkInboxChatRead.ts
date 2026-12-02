import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { inboxKeys } from '@/hooks/api/useInbox';
import { markInboxChatRead } from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';

type MarkInboxChatReadInput = {
  slug: string;
  teamId: string;
  chatId: string;
};

export function useMarkInboxChatRead(): UseMutationResult<
  void,
  Error,
  MarkInboxChatReadInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    retry: 1,

    mutationFn: async ({ slug, teamId, chatId }: MarkInboxChatReadInput) => {
      const { response } = await markInboxChatRead({
        path: { slug, chatId },
        throwOnError: true,
      });
      await refreshAfterWrite(queryClient, response, [
        inboxKeys.forWorkspace(slug),
        chatKeys.one(chatId),
        chatKeys.forTeam(teamId),
      ]);
    },
  });
}
