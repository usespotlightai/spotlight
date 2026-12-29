import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { readOfChat } from '@/hooks/api/inboxReads';
import { chatKeys } from '@/hooks/api/useChats';
import { inboxKeys } from '@/hooks/api/useInbox';
import { agentKeys } from '@/lib/agent-keys';
import { markInboxChatRead } from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';
import { type SendResult, sentOrKept } from '@/lib/saved-inbox-writes';

type MarkInboxChatReadInput = {
  slug: string;
  teamId: string;
  chatId: string;
};

export function useMarkInboxChatRead(): UseMutationResult<
  SendResult,
  Error,
  MarkInboxChatReadInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    retry: 1,
    meta: { quiet: true },

    mutationFn: ({ slug, teamId, chatId }: MarkInboxChatReadInput) =>
      sentOrKept(
        queryClient,
        readOfChat(queryClient, slug, chatId),
        async (sender) => {
          const { response } = await markInboxChatRead({
            ...sender,
            path: { slug, chatId },
            throwOnError: true,
          });
          await refreshAfterWrite(queryClient, response, [
            inboxKeys.forWorkspace(slug),
            chatKeys.one(chatId),
            chatKeys.forTeam(teamId),
            agentKeys.presences,
          ]);
        },
      ),
  });
}
