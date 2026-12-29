import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { chatJournalSource } from '@/hooks/api/useChatJournal';
import { journalKeys } from '@/hooks/api/useRunJournals';
import type { RunJournal } from '@/lib/inbox';

/** What an agent did in one run of a chat. */
export function useRunJournal(
  teamId: string,
  chatId: string,
  runId: string,
): UseQueryResult<RunJournal[]> {
  return useQuery({
    queryKey: journalKeys.ofRun(runId),
    queryFn: () => chatJournalSource(teamId, chatId).journal(runId),
    meta: { persist: false },
  });
}
