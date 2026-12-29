import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { inboxKeys } from '@/hooks/api/useInbox';
import { agentKeys } from '@/lib/agent-keys';
import { decideChatApproval } from '@/lib/api';
import type { ApprovalAnswer } from '@/lib/approval';
import { refreshAfterWrite } from '@/lib/live-writes';

type DecideChatApprovalInput = {
  teamId: string;
  chatId: string;
  position: number;
  answer: ApprovalAnswer;
};

/** Approves or dismisses what an agent asked for in a chat. */
export function useDecideChatApproval(): UseMutationResult<
  void,
  Error,
  DecideChatApprovalInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ answer, ...path }: DecideChatApprovalInput) => {
      const { approve, body, inputs } = answer;
      const { response } = await decideChatApproval({
        path,
        body: {
          approve,
          ...(body !== '' && { body }),
          ...(inputs && { inputs: [...inputs] }),
        },
        throwOnError: true,
      });
      await refreshAfterWrite(queryClient, response, [
        chatKeys.one(path.chatId),
        inboxKeys.all,
        agentKeys.presences,
      ]);
    },
    // Somebody else may have decided first.
    onError: (_error, { chatId }) => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.one(chatId) });
    },
  });
}
