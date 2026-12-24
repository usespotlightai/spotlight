import type { QueryClient } from '@tanstack/react-query';

import {
  type BoardTaskResponseDto,
  readBoardChanges,
  type TaskResponseDto,
} from '@/lib/api';
import {
  inTextOrder,
  readSynced,
  type SyncedList,
  syncedListKeys,
} from '@/lib/synced-list';

const boardList = (teamId: string): SyncedList<BoardTaskResponseDto> => ({
  recordsKey: syncedListKeys.one('board', teamId),
  idOf: (each) => each.task.id,
  inOrder: (a, b) =>
    inTextOrder(a.rank, b.rank) || inTextOrder(a.task.id, b.task.id),
  readChanges: async (since, { signal }) => {
    const { data } = await readBoardChanges({
      path: { teamId },
      query: { since },
      signal,
      throwOnError: true,
    });
    const { tasks, ...changes } = data;

    return { ...changes, items: tasks, next: null };
  },
});

export const readBoard = async (
  queryClient: QueryClient,
  teamId: string,
  signal: AbortSignal,
): Promise<TaskResponseDto[]> =>
  (await readSynced(queryClient, boardList(teamId), signal)).map(
    (each) => each.task,
  );
