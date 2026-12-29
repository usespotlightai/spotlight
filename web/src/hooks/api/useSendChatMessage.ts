import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { inboxKeys } from '@/hooks/api/useInbox';
import { useStillOpen } from '@/hooks/useStillOpen';
import { sendChatMessage } from '@/lib/api';
import type { SentMessage } from '@/lib/chat';
import { countSentMessage } from '@/lib/github-star-prompt';
import { refreshAfterWrite } from '@/lib/live-writes';
import { type SendResult, sentOrKept } from '@/lib/saved-inbox-writes';
import { timeZone } from '@/lib/time-zone';

type SendChatMessageInput = {
  teamId: string;
  chatId: string;
  body: string;
  attachments: string[];
  // Absent for a chat with a named agent, which has its own.
  model?: string;
  effort?: string;
  shown: SentMessage;
  // The last message that the person saw.
  after: number;
};

export function useSendChatMessage(): UseMutationResult<
  SendResult,
  Error,
  SendChatMessageInput
> {
  const queryClient = useQueryClient();
  const stillOpen = useStillOpen();

  return useMutation({
    mutationFn: ({
      teamId,
      chatId,
      body,
      attachments,
      shown,
      after,
      ...chosen
    }: SendChatMessageInput) => {
      const settings = {
        ...(chosen.model !== undefined && { model: chosen.model || null }),
        ...(chosen.effort !== undefined && { effort: chosen.effort || null }),
        timeZone: timeZone(),
      };

      return sentOrKept(
        queryClient,
        {
          kind: 'chat-message',
          shown,
          after,
          sentAt: Date.now(),
          teamId,
          chatId,
          body,
          attachments,
          ...settings,
        },
        async (sender) => {
          const { response } = await sendChatMessage({
            ...sender,
            path: { teamId, chatId },
            body: { body, attachments, ...settings },
            throwOnError: true,
          });
          void refreshAfterWrite(queryClient, response, [
            chatKeys.one(chatId),
            inboxKeys.all,
            chatKeys.forTeam(teamId),
          ]);
        },
        { stillOpen, message: { body, files: shown.attachments } },
      );
    },
    onSuccess: (sent) => {
      if (sent === 'confirmed' || sent === 'direct') {
        void countSentMessage();
      }
    },
  });
}
