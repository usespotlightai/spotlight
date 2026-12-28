import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { agentKeys } from '@/lib/agent-keys';
import {
  type ChatResponseDto,
  replyInThread,
  type ReplyInThreadRequestDto,
} from '@/lib/api';
import { forgetOnDevice, uploadFromDevice } from '@/lib/device-files';
import { countSentMessage } from '@/lib/github-star-prompt';
import { refreshAfterWrite } from '@/lib/live-writes';
import { timeZone } from '@/lib/time-zone';

type ReplyInThreadInput = Omit<ReplyInThreadRequestDto, 'timeZone'> & {
  teamId: string;
  agentId: string;
  attachments: string[];
};

/** Starts the thread of a message in an agent's team chat. */
export function useReplyInThread(): UseMutationResult<
  ChatResponseDto,
  Error,
  ReplyInThreadInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, agentId, ...body }: ReplyInThreadInput) => {
      await uploadFromDevice(body.attachments);

      const { data, response } = await replyInThread({
        path: { teamId, agentId },
        body: { ...body, timeZone: timeZone() },
        throwOnError: true,
      });
      void forgetOnDevice(body.attachments);
      queryClient.setQueryData(chatKeys.one(data.id), data);
      // The thread takes the place of the message once it is in the list.
      await refreshAfterWrite(queryClient, response, [
        chatKeys.threadsWith(teamId, agentId),
        agentKeys.presences,
      ]);
      return data;
    },
    onSuccess: () => void countSentMessage(),
  });
}
