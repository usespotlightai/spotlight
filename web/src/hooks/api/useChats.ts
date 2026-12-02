import { queryOptions } from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import { usePagedList, type PagedList } from '@/hooks/api/usePagedList';
import { listChats, type ChatSummaryResponseDto } from '@/lib/api';
import { liveStaleTime, useLivePoll } from '@/lib/live';
import { required } from '@/lib/required';

export const chatKeys = {
  all: ['chats'] as const,
  each: ['chat'] as const,
  forTeam: (teamId?: string) => ['chats', teamId ?? null] as const,
  one: (chatId?: string) => ['chat', chatId ?? null] as const,
  searched: (teamId: string, search: string) =>
    ['chats', teamId, 'search', search] as const,
};

const SEARCHED_AT_MOST = 5;

// The caller's chats on a team whose title holds each word of a search.
export const searchedChatsQuery = (
  teamId: string,
  search: string,
): SharedQuery<
  ChatSummaryResponseDto[],
  ReturnType<typeof chatKeys.searched>
> =>
  queryOptions({
    queryKey: chatKeys.searched(teamId, search),
    queryFn: async ({ signal }) => {
      const { data } = await listChats({
        path: { teamId },
        query: { search, limit: SEARCHED_AT_MOST },
        signal,
        throwOnError: true,
      });
      return data.items;
    },
  });

const POLL_MS = 10_000;

export function useChats(
  teamId: string | undefined,
): PagedList<ChatSummaryResponseDto> {
  const livePollMs = useLivePoll(POLL_MS);

  return usePagedList({
    queryKey: chatKeys.forTeam(teamId),
    enabled: Boolean(teamId),
    pollMs: livePollMs,
    staleTime: liveStaleTime,
    keyOf: (chat) => chat.id,
    fetchPage: async (before?: string) => {
      const { data } = await listChats({
        path: { teamId: required(teamId) },
        query: { before },
        throwOnError: true,
      });
      return data;
    },
  });
}
