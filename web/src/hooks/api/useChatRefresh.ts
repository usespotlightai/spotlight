import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import { chatKeys } from '@/hooks/api/useChats';
import { inboxKeys } from '@/hooks/api/useInbox';
import { journalKeys } from '@/hooks/api/useRunJournals';
import { useRunStream } from '@/hooks/api/useRunStream';
import type { Chat } from '@/lib/chat';
import { nonEmpty } from '@/lib/non-empty';

export function useChatRefresh(chatId: string | undefined, chat?: Chat): void {
  const queryClient = useQueryClient();
  const runId = chat?.runId ?? undefined;
  const lastRunId = useRef(runId);

  useEffect(() => {
    if (nonEmpty(runId)) {
      lastRunId.current = runId;
    }
  }, [runId]);

  const bump = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: journalKeys.ofRun(runId) });
    void queryClient.invalidateQueries({ queryKey: chatKeys.one(chatId) });
  }, [queryClient, chatId, runId]);

  useRunStream(runId, Boolean(runId), chat?.progress ?? null, bump);

  const progress = chat?.progress;
  const messageCount = chat?.messages.length;
  const loaded = chat !== undefined;
  const seen = useRef<string | null>(null);

  // Refresh what a chat changes elsewhere only when it changes, not when it
  // opens: opening a chat would otherwise fetch the inbox again for each
  // step of loading (QA R6-48).
  useEffect(() => {
    if (!loaded) {
      return;
    }

    const now = `${chatId}:${progress}:${messageCount}`;
    const before = seen.current;
    seen.current = now;

    if (before === null || !before.startsWith(`${chatId}:`) || before === now) {
      return;
    }

    void queryClient.invalidateQueries({ queryKey: inboxKeys.all });
    void queryClient.invalidateQueries({
      queryKey: journalKeys.runsOfChat(chatId),
    });
    if (nonEmpty(lastRunId.current)) {
      void queryClient.invalidateQueries({
        queryKey: journalKeys.ofRun(lastRunId.current),
      });
    }
  }, [queryClient, chatId, loaded, progress, messageCount]);
}
