import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { agentKeys } from '@/lib/agent-keys';
import {
  type ChatResponseDto,
  startThread,
  type StartThreadRequestDto,
} from '@/lib/api';
import { forgetOnDevice, uploadFromDevice } from '@/lib/device-files';
import { countSentMessage } from '@/lib/github-star-prompt';
import { refreshAfterWrite } from '@/lib/live-writes';
import { timeZone } from '@/lib/time-zone';

type StartThreadInput = Omit<StartThreadRequestDto, 'timeZone'> & {
  teamId: string;
  agentId: string;
  attachments: string[];
};

/** Starts a thread of an agent that is about no message of its team chat. */
export function useStartThread(): UseMutationResult<
  ChatResponseDto,
  Error,
  StartThreadInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, agentId, ...body }: StartThreadInput) => {
      await uploadFromDevice(body.attachments);

      const { data, response } = await startThread({
        path: { teamId, agentId },
        body: { ...body, timeZone: timeZone() },
        throwOnError: true,
      });
      void forgetOnDevice(body.attachments);
      queryClient.setQueryData(chatKeys.one(data.id), data);
      await refreshAfterWrite(queryClient, response, [
        chatKeys.threadsWith(teamId, agentId),
        agentKeys.presences,
      ]);
      return data;
    },
    onSuccess: () => void countSentMessage(),
  });
}
