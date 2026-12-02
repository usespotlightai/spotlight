import { useEffect, useRef } from 'react';

import { useMarkInboxChatRead } from '@/hooks/api/useMarkInboxChatRead';
import type { Chat } from '@/lib/chat';
import { nonEmpty } from '@/lib/non-empty';

export function useMarkChatReadOnView(
  slug: string | undefined,
  teamId: string | undefined,
  chat?: Chat,
): void {
  const { mutate } = useMarkInboxChatRead();
  const seen = useRef<string | null>(null);
  const chatId = chat?.id;
  const messageCount = chat?.messages.length;
  const answering = chat ? chat.progress !== null : false;

  useEffect(() => {
    if (!nonEmpty(slug) || !nonEmpty(teamId) || !nonEmpty(chatId)) {
      return;
    }

    const at = `${chatId}:${messageCount}:${answering}`;

    if (seen.current === at) {
      return;
    }

    seen.current = at;
    mutate({ slug, teamId, chatId });
  }, [slug, teamId, chatId, messageCount, answering, mutate]);
}
