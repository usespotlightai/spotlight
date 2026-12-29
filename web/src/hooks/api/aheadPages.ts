import type {
  QueryClient,
  QueryExecuteOptions,
  QueryKey,
} from '@tanstack/react-query';

import { chatQuery } from '@/hooks/api/useChat';
import {
  chatJournalSource,
  CHAT_RUNS_SHOWN_FIRST,
} from '@/hooks/api/useChatJournal';
import { inboxItemQuery, inboxNoticeQuery } from '@/hooks/api/useInbox';
import { keepJournals } from '@/hooks/api/useRunJournals';
import { runNotesQuery } from '@/hooks/api/useRunNotes';
import { taskJournalSource } from '@/hooks/api/useTaskJournal';
import { taskMovesQuery } from '@/hooks/api/useTaskMoves';
import { taskProposalsQuery } from '@/hooks/api/useTaskProposals';
import { taskPullRequestsQuery } from '@/hooks/api/useTaskPullRequests';
import { taskRunsQuery } from '@/hooks/api/useTaskRuns';
import { teamRunQuery } from '@/hooks/api/useTeamRuns';
import type { TaskResponseDto } from '@/lib/api';
import {
  entryKey,
  type InboxChat,
  type InboxEntry,
  type InboxItem,
  type InboxNotice,
  type InboxRun,
  runsShownFirst,
} from '@/lib/inbox';
import { type AheadPage, readAhead } from '@/lib/load-ahead';

const ENTRIES_AT_MOST = 30;
const TASKS_AT_MOST = 30;

const ahead = <T, K extends QueryKey>(
  client: QueryClient,
  query: QueryExecuteOptions<T, Error, T, T, K>,
): Promise<T> =>
  readAhead(client, {
    queryKey: query.queryKey,
    read: () => client.query({ ...query, staleTime: 0 }),
  });

export type Loading = {
  readonly client: QueryClient;
  readonly slug: string;
  readonly stopped: () => boolean;
};

// While an agent works its notes come often, so a page is loaded again when the agent stops.
const versionOf = (...parts: readonly unknown[]): string =>
  JSON.stringify(parts);

const runAhead = async (
  { client, slug, stopped }: Loading,
  teamId: string,
  runId: string,
): Promise<void> => {
  await ahead(client, teamRunQuery(teamId, runId));
  const conversation = await ahead(client, runNotesQuery(teamId, runId));

  await ahead(client, taskPullRequestsQuery(teamId, conversation.taskId));
  await keepJournals(
    client,
    taskJournalSource(slug, conversation.taskId),
    [runId, conversation.latestRun.id],
    { stopped },
  );
};

const itemPage = (
  { client, slug, stopped }: Loading,
  item: InboxItem,
): AheadPage => {
  const query = inboxItemQuery(slug, item.id);

  return {
    id: entryKey(item),
    version: versionOf(
      item.askedAt,
      item.runId,
      item.progress,
      item.currentStation,
      item.progress === null && item.lastNote?.position,
      item.parts.map((part) => [part.id, part.at, part.open]),
    ),
    mainKey: query.queryKey,
    load: async () => {
      const view = await ahead(client, query);

      if (view.conversationId === null) {
        return;
      }

      await ahead(client, taskPullRequestsQuery(view.teamId, view.taskId));
      await keepJournals(
        client,
        taskJournalSource(slug, view.taskId),
        runsShownFirst(view),
        { stopped },
      );
    },
  };
};

const chatPage = ({ client, stopped }: Loading, chat: InboxChat): AheadPage => {
  const query = chatQuery(chat.teamId, chat.id);

  return {
    id: entryKey(chat),
    version: versionOf(chat.askedAt, chat.progress, chat.openProposals),
    mainKey: query.queryKey,
    load: async () => {
      const { runId } = await ahead(client, query);

      await keepJournals(
        client,
        chatJournalSource(chat.teamId, chat.id),
        [runId],
        { newestFirst: CHAT_RUNS_SHOWN_FIRST, stopped },
      );
    },
  };
};

const noticePage = (
  { client, slug }: Loading,
  notice: InboxNotice,
): AheadPage => {
  const query = inboxNoticeQuery(slug, notice.id);

  return {
    id: entryKey(notice),
    version: versionOf(notice.askedAt),
    mainKey: query.queryKey,
    load: async () => {
      await ahead(client, query);
    },
  };
};

const runPage = (loading: Loading, run: InboxRun): AheadPage => ({
  id: entryKey(run),
  version: versionOf(run.askedAt, run.progress, run.waiting),
  mainKey: runNotesQuery(run.teamId, run.id).queryKey,
  load: () => runAhead(loading, run.teamId, run.id),
});

export const inboxPages = (
  loading: Loading,
  entries: readonly InboxEntry[],
): AheadPage[] =>
  entries.slice(0, ENTRIES_AT_MOST).map((entry) => {
    switch (entry.kind) {
      case 'task':
        return itemPage(loading, entry);
      case 'chat':
        return chatPage(loading, entry);
      case 'notice':
        return noticePage(loading, entry);
      case 'run':
        return runPage(loading, entry);
    }
  });

export type TeamTask = {
  readonly teamId: string;
  readonly task: TaskResponseDto;
};

const attention = ({ task }: TeamTask): number => {
  if (task.waitingForYou) {
    return 0;
  }

  return task.progress === null ? 2 : 1;
};

export const taskPages = (
  loading: Loading,
  tasks: readonly TeamTask[],
): AheadPage[] => {
  const { client } = loading;

  return tasks
    .filter(({ task }) => !task.finished)
    .toSorted(
      (a, b) =>
        attention(a) - attention(b) ||
        Date.parse(b.task.createdAt) - Date.parse(a.task.createdAt),
    )
    .slice(0, TASKS_AT_MOST)
    .map(({ teamId, task }) => {
      const runs = taskRunsQuery(teamId, task.id);

      return {
        id: `task-page:${task.id}`,
        version: versionOf(
          task.revision,
          task.stationId,
          task.progress,
          task.progress === null && task.note?.position,
          task.pullRequests,
        ),
        mainKey: runs.queryKey,
        load: async () => {
          const latest = (await ahead(client, runs)).at(0);

          await ahead(client, taskMovesQuery(teamId, task.id));
          await ahead(client, taskProposalsQuery(teamId, task.id));

          if (latest === undefined) {
            await ahead(client, taskPullRequestsQuery(teamId, task.id));
          } else {
            await runAhead(loading, teamId, latest.id);
          }
        },
      };
    });
};
