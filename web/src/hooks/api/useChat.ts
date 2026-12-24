import {
  queryOptions,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import { chatKeys } from '@/hooks/api/useChats';
import { readChat, type ChatResponseDto } from '@/lib/api';
import { useLivePoll } from '@/lib/live';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';

const POLL_MS = 5_000;

export const chatQuery = (
  teamId: string | undefined,
  chatId: string | undefined,
): SharedQuery<ChatResponseDto, ReturnType<typeof chatKeys.one>> =>
  queryOptions({
    queryKey: chatKeys.one(chatId),
    enabled: nonEmpty(teamId) && nonEmpty(chatId),
    queryFn: async () => {
      const { data } = await readChat({
        path: { teamId: required(teamId), chatId: required(chatId) },
        throwOnError: true,
      });
      return data;
    },
  });

export function useChat(
  teamId: string | undefined,
  chatId: string | undefined,
): UseQueryResult<ChatResponseDto> {
  const pollMs = useLivePoll(POLL_MS);

  return useQuery({
    ...chatQuery(teamId, chatId),
    refetchInterval: (query) =>
      query.state.data?.progress === 'queued' ? POLL_MS : pollMs,
  });
}
