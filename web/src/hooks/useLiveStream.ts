import {
  type QueryKey,
  useIsRestoring,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';

import { taskKeys } from '@/hooks/api/taskQueries';
import { agentNoteKeys } from '@/hooks/api/useAgentNotes';
import { artifactKeys } from '@/hooks/api/useArtifacts';
import { chatKeys } from '@/hooks/api/useChats';
import { goalKeys } from '@/hooks/api/useGoals';
import { inboxKeys } from '@/hooks/api/useInbox';
import { journalKeys } from '@/hooks/api/useRunJournals';
import { taskMoveKeys } from '@/hooks/api/useTaskMoves';
import { taskProposalKeys } from '@/hooks/api/useTaskProposals';
import { taskRunKeys } from '@/hooks/api/useTaskRuns';
import { taskServerKeys } from '@/hooks/api/useTaskServers';
import { taskTraceKeys } from '@/hooks/api/useTaskTrace';
import { teamRunKeys } from '@/hooks/api/useTeamRuns';
import { agentKeys } from '@/lib/agent-keys';
import {
  changeOf,
  LIVE_BATCH_MS,
  LIVE_URL,
  type LiveChange,
  parsed,
  readyOf,
  setFresh,
  setLive,
} from '@/lib/live';
import {
  answerWaitOf,
  connectionsOf,
  firstConnection,
  isLive,
  type LiveConnection,
  type LiveConnectionEvent,
  liveConnectionMachine,
} from '@/lib/live-connection-machine';
import {
  LIVE_SEQUENCES_KEY,
  liveSequences,
  type Sequences,
  sinceQuery,
} from '@/lib/live-sequences';
import type { InboxNotification } from '@/lib/notifications';
import { syncedListKeys } from '@/lib/synced-list';

export const READY_WAIT_MS = 5_000;
export const GAP_WAIT_MS = 2_000;

const LIVE_POLLED: readonly QueryKey[] = [
  chatKeys.each,
  chatKeys.all,
  taskKeys.all,
  inboxKeys.all,
  teamRunKeys.all,
  artifactKeys.all,
  goalKeys.all,
  agentKeys.all,
];

export const queriesTouchedBy = (change: LiveChange): QueryKey[] => {
  const { chatId, taskId, runId } = change.ids;

  switch (change.topic) {
    case 'chat':
      return chatId
        ? [
            chatKeys.one(chatId),
            chatKeys.all,
            journalKeys.runsOfChat(chatId),
            agentKeys.presences,
          ]
        : [chatKeys.each, chatKeys.all, agentKeys.presences];
    case 'task':
      return [
        taskKeys.all,
        inboxKeys.all,
        teamRunKeys.all,
        goalKeys.all,
        agentKeys.presences,
        ...(taskId
          ? [
              taskRunKeys.forTask(taskId),
              taskMoveKeys.forTask(taskId),
              taskProposalKeys.forTask(taskId),
              agentNoteKeys.onTask(taskId),
              taskTraceKeys.forTask(taskId),
              journalKeys.runsOfTask(taskId),
            ]
          : []),
      ];
    case 'run':
      return [
        teamRunKeys.all,
        taskKeys.all,
        chatKeys.all,
        chatKeys.each,
        inboxKeys.all,
        agentKeys.presences,
        ...(runId ? [journalKeys.ofRun(runId)] : []),
      ];
    // An open chat shows whom its questions wait for, as the inbox knows it.
    case 'inbox':
      return [inboxKeys.all, agentKeys.presences, chatKeys.each];
    case 'sandbox':
      return [taskServerKeys.all];
    case 'artifact':
      return [artifactKeys.all];
    case 'goal':
      return [goalKeys.all];
    case 'agent':
      return [agentKeys.all];
    case 'workspaces':
      return [];
  }
};

const keyOf = (key: QueryKey): string => JSON.stringify(key);

const filled = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';

const isNotification = (value: unknown): value is InboxNotification =>
  typeof value === 'object' &&
  value !== null &&
  'id' in value &&
  filled(value.id) &&
  'path' in value &&
  filled(value.path) &&
  'kind' in value &&
  (value.kind === 'task' || value.kind === 'notice') &&
  'title' in value &&
  typeof value.title === 'string' &&
  'body' in value &&
  (value.body === null || typeof value.body === 'string') &&
  'at' in value &&
  typeof value.at === 'string';

type Listeners = Readonly<
  Record<string, (event: MessageEvent<string>) => void>
>;

interface LiveStream {
  readonly resumed: boolean;
  close(): void;
}

const connected = (since: Sequences, listeners: Listeners): LiveStream => {
  const query = sinceQuery(since);
  const stream = new EventSource(query ? `${LIVE_URL}?${query}` : LIVE_URL, {
    withCredentials: true,
  });

  for (const [type, listener] of Object.entries(listeners)) {
    stream.addEventListener(type, listener);
  }

  return {
    resumed: query.length > 0,
    close: () => {
      for (const [type, listener] of Object.entries(listeners)) {
        stream.removeEventListener(type, listener);
      }
      stream.close();
    },
  };
};

export function useLiveStream(
  onNotification: (notification: InboxNotification) => void,
): void {
  const queryClient = useQueryClient();
  const restoring = useIsRestoring();
  const notified = useEffectEvent(onNotification);

  useEffect(() => {
    if (restoring || typeof EventSource === 'undefined') {
      return;
    }

    const stored =
      queryClient.getQueryData<Sequences>(LIVE_SEQUENCES_KEY) ?? {};
    const pending = new Map<string, QueryKey>();
    const sources = new Map<number, LiveStream>();
    let live: LiveConnection = firstConnection(1);
    let opened = 1;
    const nextConnection = () => {
      opened += 1;
      return opened;
    };
    let flushing: ReturnType<typeof setTimeout> | undefined;
    let reopening: ReturnType<typeof setTimeout> | undefined;
    let gapping: ReturnType<typeof setTimeout> | undefined;
    let waitingReady: ReturnType<typeof setTimeout> | undefined;
    let settling: Promise<unknown> = Promise.resolve();
    let stopped = false;
    let accessChanged = false;

    const refreshed = (keys: readonly QueryKey[] | null, upTo: Sequences) => {
      const cache = queryClient.getQueryCache();
      const covered = new Set(
        (keys ?? [])
          .flatMap((queryKey) => cache.findAll({ queryKey }))
          .map((query) => query.queryHash),
      );
      const kept = new Set(
        keys === null
          ? []
          : cache
              .getAll()
              .map((query) => query.queryHash)
              .filter((hash) => !covered.has(hash)),
      );
      const work =
        keys === null
          ? queryClient.invalidateQueries()
          : Promise.all(
              keys.map((queryKey) =>
                queryClient.invalidateQueries({ queryKey }),
              ),
            );

      settling = Promise.all([settling, work.catch(() => undefined)]).then(
        () => {
          if (stopped) {
            return;
          }

          liveSequences.settle(upTo, kept);
          queryClient.setQueryData(LIVE_SEQUENCES_KEY, liveSequences.settled());
        },
      );
    };

    const optimisticPending = () =>
      queryClient.isMutating({
        predicate: (mutation) => mutation.meta?.optimistic === true,
      }) > 0;

    const flush = () => {
      flushing = undefined;

      if (optimisticPending()) {
        flushing = setTimeout(flush, LIVE_BATCH_MS);
        return;
      }

      const keys = [...pending.values()];
      pending.clear();
      refreshed(keys, liveSequences.applied());
    };

    const refetchEverything = () => {
      pending.clear();
      clearTimeout(flushing);
      flushing = undefined;
      refreshed(null, liveSequences.applied());
    };

    const step = (event: LiveConnectionEvent): boolean => {
      const before = live;
      const after = liveConnectionMachine(before, event);

      if (after === before) {
        return false;
      }

      live = after;
      const kept = new Set(connectionsOf(after));

      for (const [id, source] of sources) {
        if (!kept.has(id)) {
          source.close();
          sources.delete(id);
        }
      }

      for (const id of kept) {
        if (!sources.has(id)) {
          sources.set(id, open(id));
        }
      }

      if (after.state === 'waiting') {
        reopening = setTimeout(
          () => step({ type: 'reopen', connection: nextConnection() }),
          after.delayMs,
        );
      }

      setLive(isLive(after));

      if (isLive(before) && !isLive(after)) {
        setFresh(false);
      }

      return true;
    };

    const replace = () => {
      step({ type: 'replace', connection: nextConnection() });
    };

    const ready = (id: number, source: LiveStream, data: string) => {
      if (!step({ type: 'ready', connection: id })) {
        return;
      }

      const { complete, heads } = readyOf(data);

      clearTimeout(waitingReady);
      waitingReady = undefined;

      if (complete) {
        liveSequences.caughtUp(heads);

        if (accessChanged) {
          refetchEverything();
        }
      } else if (source.resumed) {
        liveSequences.restarted(heads);
        refetchEverything();
      } else {
        liveSequences.restarted(heads);
        refreshed(LIVE_POLLED, liveSequences.applied());
      }

      accessChanged = false;
      setFresh(true);
    };

    const watchGap = () => {
      if (gapping !== undefined || !liveSequences.hasGap()) {
        return;
      }

      gapping = setTimeout(() => {
        gapping = undefined;

        if (liveSequences.hasGap()) {
          replace();
        }
      }, GAP_WAIT_MS);
    };

    const changed = (event: MessageEvent<string>) => {
      const change = changeOf(event.data);

      if (!change) {
        return;
      }

      if (change.position && !liveSequences.received(change.position)) {
        return;
      }

      watchGap();

      if (change.topic === 'workspaces') {
        accessChanged = true;
        void queryClient.cancelQueries({ queryKey: taskKeys.all });
        queryClient.removeQueries({ queryKey: syncedListKeys.all });
        queryClient.removeQueries({ queryKey: taskKeys.all, type: 'inactive' });
        replace();
        return;
      }

      for (const queryKey of queriesTouchedBy(change)) {
        pending.set(keyOf(queryKey), queryKey);
      }

      if (flushing === undefined) {
        flushing = setTimeout(flush, LIVE_BATCH_MS);
      }
    };

    const notification = (event: MessageEvent<string>) => {
      const arrived = parsed(event.data);

      if (isNotification(arrived)) {
        notified(arrived);
      }
    };

    function open(id: number): LiveStream {
      const answering = setTimeout(
        () => {
          if (step({ type: 'unanswered', connection: id })) {
            watchGap();
          }
        },
        answerWaitOf(live, READY_WAIT_MS),
      );
      const source = connected(liveSequences.applied(), {
        ready: (event) => {
          clearTimeout(answering);
          ready(id, source, event.data);
        },
        changed,
        resync: replace,
        reopen: replace,
        notification,
        error: () => step({ type: 'lost', connection: id }),
      });

      return {
        resumed: source.resumed,
        close: () => {
          clearTimeout(answering);
          source.close();
        },
      };
    }

    liveSequences.reset(stored);

    if (Object.keys(stored).length > 0) {
      setFresh(true);
      waitingReady = setTimeout(() => {
        waitingReady = undefined;
        setFresh(false);
        refetchEverything();
      }, READY_WAIT_MS);
    }

    for (const id of connectionsOf(live)) {
      sources.set(id, open(id));
    }

    return () => {
      stopped = true;
      clearTimeout(flushing);
      clearTimeout(reopening);
      clearTimeout(gapping);
      clearTimeout(waitingReady);
      for (const source of sources.values()) {
        source.close();
      }
      sources.clear();
      setLive(false);
      setFresh(false);
    };
  }, [queryClient, restoring]);
}
