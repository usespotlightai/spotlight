import { useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { savedTaskWrites } from '@/lib/saved-task-writes';
import type { TaskWrite } from '@/lib/task-writes';

export function useTaskWrites(teamId?: string): readonly TaskWrite[] {
  const { watch, unconfirmed } = savedTaskWrites(useQueryClient());
  const writes = useSyncExternalStore(watch, unconfirmed);

  return teamId === undefined
    ? writes
    : writes.filter((each) => each.teamId === teamId);
}
