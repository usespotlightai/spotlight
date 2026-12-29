import type { QueryClient } from '@tanstack/react-query';

import { taskKeys } from '@/hooks/api/taskQueries';
import { lineKeys } from '@/hooks/api/useLines';
import {
  addTask,
  assignTask,
  blockTask,
  deleteTask,
  type LineResponseDto,
  moveTask,
  readTask,
  type TaskResponseDto,
} from '@/lib/api';
import { readBoard } from '@/lib/board-sync';
import {
  filesArrived,
  forgetOnDevice,
  uploadFromDevice,
  watchDeviceFiles,
} from '@/lib/device-files';
import { t } from '@/lib/i18n';
import { failureMessage } from '@/lib/request-failure';
import {
  ANSWER_WITHIN_MS,
  betweenTabs,
  inOneTab,
  perOwner,
  retryAfterMs,
  savedInBrowser,
  sentBy,
  statusOf,
  unreachable,
  whenAny,
  whenReachable,
} from '@/lib/saved-queue';
import {
  alreadyDone,
  basedOn,
  fallsWith,
  mayWait,
  type NewTaskWrite,
  type TaskWrite,
  withWrites,
  waitsFor,
} from '@/lib/task-writes';
import { toast } from '@/lib/toast';
import {
  createWriteQueue,
  type Sending,
  type WriteQueue,
  type WriteResult,
} from '@/lib/write-queue';

const STORAGE_KEY = 'spotlight:task-writes';

type TaskAnswer = TaskResponseDto | null;

const request = async (
  write: TaskWrite,
  owner: string | null,
  onlyWithoutAgent: boolean,
): Promise<TaskAnswer> => {
  const { teamId, taskId } = write;
  const sending = {
    signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    throwOnError: true,
    ...sentBy(owner),
  } as const;

  switch (write.kind) {
    case 'add': {
      const { lineId, task, attachments } = write;
      const { data } = await addTask({
        ...sending,
        path: { teamId, lineId, stationId: task.stationId },
        body: {
          id: taskId,
          title: task.title,
          description: task.description,
          attachments: [...attachments],
          onlyWithoutAgent,
        },
      });
      void forgetOnDevice(attachments);
      return data;
    }
    case 'move': {
      const { lineId, revision, stationId, afterTaskId, reason } = write;
      const { data } = await moveTask({
        ...sending,
        path: { teamId, lineId, taskId },
        body: { revision, stationId, afterTaskId, reason, onlyWithoutAgent },
      });
      return data;
    }
    case 'assign': {
      const { data } = await assignTask({
        ...sending,
        path: { teamId, taskId },
        body: {
          assigneeId: write.assignee?.id ?? null,
          expectedAssigneeId: write.was,
        },
      });
      return data;
    }
    case 'block': {
      const { data } = await blockTask({
        ...sending,
        path: { teamId, taskId },
        body: {
          blockedBy: write.blockedBy.map((each) => each.id),
          expectedBlockedBy: [...write.was],
        },
      });
      return data;
    }
    case 'delete':
      await deleteTask({
        ...sending,
        path: { teamId, taskId },
        query: { onlyWithoutAgent },
      });
      return null;
  }
};

const taskNow = async (
  { teamId, taskId }: TaskWrite,
  owner: string | null,
): Promise<TaskResponseDto | undefined> => {
  try {
    const { data } = await readTask({
      path: { teamId, taskId },
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      throwOnError: true,
      ...sentBy(owner),
    });

    return data;
  } catch (error) {
    if (statusOf(error) === 404) {
      return undefined;
    }

    throw error;
  }
};

// An earlier try can have reached the server with its answer lost, so a refusal can mean that it is done.
const doneBefore = async (
  write: TaskWrite,
  error: unknown,
  owner: string | null,
): Promise<TaskAnswer | undefined> => {
  if (write.kind === 'delete' && statusOf(error) === 404) {
    return null;
  }

  if (statusOf(error) !== 409) {
    return undefined;
  }

  const task = await taskNow(write, owner);

  return task && alreadyDone(write, task) ? task : undefined;
};

const sendingFor =
  (owner: string | null) =>
  async (write: TaskWrite, sending: Sending): Promise<TaskAnswer> => {
    try {
      return await request(write, owner, sending.mayWait);
    } catch (error) {
      const done =
        sending.late || write.kind === 'assign' || write.kind === 'block'
          ? await doneBefore(write, error, owner)
          : undefined;

      if (done === undefined) {
        throw error;
      }

      return done;
    }
  };

const NOT_DONE: Readonly<Record<TaskWrite['kind'], (task: string) => string>> =
  {
    add: (task) => t('board.savedTaskWrites.notDone.add', { task }),
    move: (task) => t('board.savedTaskWrites.notDone.move', { task }),
    assign: (task) => t('board.savedTaskWrites.notDone.assign', { task }),
    block: (task) => t('board.savedTaskWrites.notDone.block', { task }),
    delete: (task) => t('board.savedTaskWrites.notDone.delete', { task }),
  };

const refusedLateIn =
  (queryClient: QueryClient) =>
  (write: TaskWrite, error: unknown): void => {
    const task =
      write.kind === 'add'
        ? write.task
        : queryClient
            .getQueryData<TaskResponseDto[]>(taskKeys.forTeam(write.teamId))
            ?.find((each) => each.id === write.taskId);

    toast.add({
      type: 'error',
      // The write is from an earlier moment, so the person can be looking elsewhere.
      timeout: 0,
      title: NOT_DONE[write.kind](
        task
          ? t('board.savedTaskWrites.namedTask', { title: task.title })
          : t('board.savedTaskWrites.unnamedTask'),
      ),
      description:
        statusOf(error) === 409
          ? write.kind === 'move'
            ? t('board.savedTaskWrites.moveConflict')
            : t('board.savedTaskWrites.changeConflict')
          : failureMessage(error),
    });
  };

const refreshedIn =
  (queryClient: QueryClient) =>
  async (writes: readonly TaskWrite[]): Promise<void> => {
    const teamIds = [...new Set(writes.map((each) => each.teamId))];

    await Promise.all(
      teamIds.map(async (teamId) => {
        const queryKey = taskKeys.forTeam(teamId);

        const others = queryClient.invalidateQueries({
          queryKey,
          predicate: (query) => query.queryKey.length > queryKey.length,
        });

        // The board is read here and not through its query: a query that is cancelled ends as if it had been read.
        if (queryClient.getQueryData(queryKey) !== undefined) {
          queryClient.setQueryData(
            queryKey,
            await readBoard(
              queryClient,
              teamId,
              AbortSignal.timeout(ANSWER_WITHIN_MS),
            ),
          );
        }

        await others;
      }),
    );
  };

export type SavedTaskWrites = Omit<WriteQueue<TaskWrite>, 'put'> & {
  readonly write: (write: NewTaskWrite) => Promise<WriteResult>;
};

const createSavedTaskWrites = (
  queryClient: QueryClient,
  owner: string | null,
): SavedTaskWrites => {
  const name = `${STORAGE_KEY}:${owner ?? ''}`;
  const tab = crypto.randomUUID();
  const { put, ...queue } = createWriteQueue<TaskWrite, TaskAnswer>({
    tab,
    storage: savedInBrowser({ key: name, lasting: owner !== null, tab }),
    channel: betweenTabs(name),
    alone: inOneTab(name),
    send: sendingFor(owner),
    ready: async (write) =>
      write.kind !== 'add' || filesArrived(write.attachments),
    waitsFor,
    unreachable,
    refresh: refreshedIn(queryClient),
    answered: (write, task) => {
      if (task) {
        queryClient.setQueryData(
          taskKeys.one(write.teamId, write.taskId),
          task,
        );
      }
    },
    rebased: (later, confirmed, answer) =>
      answer ? basedOn(later, confirmed, answer.revision) : later,
    fallsWith,
    refusedLate: refusedLateIn(queryClient),
    retryAfterMs,
    onReachable: whenAny(whenReachable, watchDeviceFiles),
  });

  return {
    ...queue,
    write: async (write) => {
      const { teamId } = write;
      const tasks = withWrites(
        queryClient.getQueryData<TaskResponseDto[]>(taskKeys.forTeam(teamId)) ??
          [],
        queue.unconfirmed().filter((each) => each.teamId === teamId),
      );

      const waits = mayWait(write, {
        lines: queryClient.getQueryData<LineResponseDto[]>(
          lineKeys.forTeam(teamId),
        ),
        tasks,
      });

      if (!waits && write.kind === 'add') {
        await uploadFromDevice(write.attachments);
      }

      return put({ ...write, id: crypto.randomUUID() }, { mayWait: waits });
    },
  };
};

export const savedTaskWrites = perOwner(createSavedTaskWrites);
