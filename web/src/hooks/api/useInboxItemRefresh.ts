import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import { inboxKeys } from '@/hooks/api/useInbox';
import { journalKeys } from '@/hooks/api/useRunJournals';
import { useRunStream } from '@/hooks/api/useRunStream';
import type { InboxItem } from '@/lib/inbox';

export function useInboxItemRefresh(
  slug: string | undefined,
  itemId: string | undefined,
  item: InboxItem | undefined,
): void {
  const queryClient = useQueryClient();
  const runId = item?.runId ?? undefined;
  const taskId = item?.taskId;
  const progress = item?.progress ?? null;

  const bump = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: journalKeys.ofRun(runId) });
    void queryClient.invalidateQueries({
      queryKey: inboxKeys.item(slug, itemId),
    });
  }, [queryClient, runId, slug, itemId]);

  useRunStream(runId, Boolean(runId), progress, bump);

  const loaded = item !== undefined;
  const previous = useRef<{
    itemId: string | undefined;
    runId: string | undefined;
    progress: InboxItem['progress'];
  } | null>(null);

  // Only a change to the item already shown refreshes its journal: the item
  // loading, or another item opening, fetches it anyway (QA R6-48).
  useEffect(() => {
    if (!loaded) {
      return;
    }

    const was = previous.current;

    if (
      was !== null &&
      was.itemId === itemId &&
      (was.runId !== runId || was.progress !== progress)
    ) {
      void queryClient.invalidateQueries({
        queryKey: journalKeys.ofRun(was.runId),
      });
      void queryClient.invalidateQueries({
        queryKey: journalKeys.runsOfTask(taskId),
      });
    }
    previous.current = { itemId, runId, progress };
  }, [queryClient, loaded, itemId, runId, progress, taskId]);
}
