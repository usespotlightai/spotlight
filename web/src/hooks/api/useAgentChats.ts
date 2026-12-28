import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { type PagedList, usePagedList } from '@/hooks/api/usePagedList';
import { agentKeys } from '@/lib/agent-keys';
import {
  type ChatSummaryResponseDto,
  listChats,
  listThreads,
  readMainChat,
} from '@/lib/api';
import { notFound } from '@/lib/error';

/** The caller's private chats with an agent, latest first. */
export function usePrivateChats(
  teamId: string,
  agentId: string,
  enabled: boolean,
): PagedList<ChatSummaryResponseDto> {
  return usePagedList({
    queryKey: chatKeys.withAgent(teamId, agentId),
    enabled,
    keyOf: (chat) => chat.id,
    fetchPage: async (before?: string) => {
      const { data } = await listChats({
        path: { teamId },
        query: { agent: agentId, before },
        throwOnError: true,
      });
      return data;
    },
  });
}

/** The threads of an agent with its team, latest first. */
export function useAgentThreads(
  teamId: string,
  agentId: string,
  enabled: boolean,
): PagedList<ChatSummaryResponseDto> {
  return usePagedList({
    queryKey: chatKeys.threadsWith(teamId, agentId),
    enabled,
    keyOf: (chat) => chat.id,
    fetchPage: async (before?: string) => {
      const { data } = await listThreads({
        path: { teamId, agentId },
        query: { before },
        throwOnError: true,
      });
      return data;
    },
  });
}

/** The id of an agent's chat with its team. Null for a caller who is not on the team. */
export function useMainChat(
  teamId: string,
  agentId: string,
): UseQueryResult<string | null> {
  return useQuery({
    queryKey: agentKeys.mainChat(agentId),
    queryFn: async ({ client, signal }) => {
      try {
        const { data } = await readMainChat({
          path: { teamId, agentId },
          signal,
          throwOnError: true,
        });
        client.setQueryData(chatKeys.one(data.id), data);
        return data.id;
      } catch (thrown) {
        if (notFound(thrown)) {
          return null;
        }
        throw thrown;
      }
    },
  });
}
