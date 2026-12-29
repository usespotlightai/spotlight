import { queryOptions } from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import type { PagedList } from '@/hooks/api/usePagedList';
import { useSyncedList } from '@/hooks/api/useSyncedList';
import {
  type ChatSummaryResponseDto,
  listChats,
  readChatChanges,
} from '@/lib/api';
import {
  inTextOrder,
  readSynced,
  type SyncedList,
  syncedListKeys,
} from '@/lib/synced-list';

export const chatKeys = {
  all: ['chats'] as const,
  each: ['chat'] as const,
  forTeam: (teamId?: string) => ['chats', teamId ?? null] as const,
  one: (chatId?: string) => ['chat', chatId ?? null] as const,
  any: (teamId: string) => ['chats', teamId, 'any'] as const,
  searched: (teamId: string, search: string) =>
    ['chats', teamId, 'search', search] as const,
  withAgent: (teamId: string, agentId: string) =>
    ['chats', teamId, 'agent', agentId] as const,
  threadsWith: (teamId: string, agentId: string) =>
    ['chats', teamId, 'agent', agentId, 'threads'] as const,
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

const chatList = (teamId: string): SyncedList<ChatSummaryResponseDto> => ({
  recordsKey: syncedListKeys.one('chats', teamId),
  idOf: (chat) => chat.id,
  inOrder: (a, b) =>
    inTextOrder(b.updatedAt, a.updatedAt) || inTextOrder(b.id, a.id),
  readChanges: async (since, { signal }) => {
    const { data } = await readChatChanges({
      path: { teamId },
      query: { since },
      signal,
      throwOnError: true,
    });
    return data;
  },
  readPage: async (before, { signal }) => {
    const { data } = await listChats({
      path: { teamId },
      query: { before },
      signal,
      throwOnError: true,
    });
    return data;
  },
});

export const chatsQuery = (
  teamId: string,
): SharedQuery<ChatSummaryResponseDto[], ReturnType<typeof chatKeys.forTeam>> =>
  queryOptions({
    queryKey: chatKeys.forTeam(teamId),
    queryFn: ({ client, signal }) =>
      readSynced(client, chatList(teamId), signal),
  });

export function useChats(
  teamId: string | undefined,
): PagedList<ChatSummaryResponseDto> {
  return useSyncedList({
    queryKey: chatKeys.forTeam(teamId),
    enabled: Boolean(teamId),
    pollMs: POLL_MS,
    list: chatList(teamId ?? ''),
  });
}
