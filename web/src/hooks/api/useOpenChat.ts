import type { UseQueryResult } from '@tanstack/react-query';

import { useChat } from '@/hooks/api/useChat';
import { useChatJournal } from '@/hooks/api/useChatJournal';
import { useChatRefresh } from '@/hooks/api/useChatRefresh';
import { useMarkChatReadOnView } from '@/hooks/api/useMarkChatReadOnView';
import type { RunJournals } from '@/hooks/api/useRunJournals';
import { useInboxWrites } from '@/hooks/useInboxWrites';
import { type Chat, withMessagesOnTheirWay } from '@/lib/chat';

export type OpenChat = {
  readonly query: UseQueryResult<Chat>;
  // With the messages that are still on their way.
  readonly chat: Chat | undefined;
  readonly journal: RunJournals;
};

/** A chat that is open on a page: it stays up to date and counts as read. */
export function useOpenChat(
  slug: string | undefined,
  teamId: string | undefined,
  chatId: string | undefined,
): OpenChat {
  const query = useChat(teamId, chatId);
  const onTheirWay = useInboxWrites().flatMap((each) =>
    each.kind === 'chat-message' && each.chatId === chatId ? [each] : [],
  );
  const chat = query.data && withMessagesOnTheirWay(query.data, onTheirWay);
  const journal = useChatJournal(teamId, chatId, [chat?.runId]);

  useChatRefresh(chatId, chat);
  useMarkChatReadOnView(slug, teamId, query.data);

  return { query, chat, journal };
}
