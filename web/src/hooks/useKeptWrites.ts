import { useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { isToldAbout } from '@/lib/inbox-writes';
import { savedInboxWrites } from '@/lib/saved-inbox-writes';
import { savedTaskWrites } from '@/lib/saved-task-writes';

export function useKeptWrites(): number {
  const queryClient = useQueryClient();
  const tasks = savedTaskWrites(queryClient);
  const inbox = savedInboxWrites(queryClient);

  return (
    useSyncExternalStore(tasks.watch, tasks.kept).length +
    useSyncExternalStore(inbox.watch, inbox.kept).filter(isToldAbout).length
  );
}
