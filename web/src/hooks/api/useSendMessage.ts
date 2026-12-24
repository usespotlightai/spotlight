import {
  type Mutation,
  type QueryClient,
  useMutation,
  useMutationState,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { taskKeys } from '@/hooks/api/taskQueries';
import { runNotesKeys } from '@/hooks/api/useRunNotes';
import { teamRunKeys } from '@/hooks/api/useTeamRuns';
import { useInboxWrites } from '@/hooks/useInboxWrites';
import { useStillOpen } from '@/hooks/useStillOpen';
import { sendMessage, sendTaskMessage } from '@/lib/api';
import { countSentMessage } from '@/lib/github-star-prompt';
import { refreshAfterWrite } from '@/lib/live-writes';
import { required } from '@/lib/required';
import {
  lastSeenIn,
  type MessageInFlight,
  type OutgoingMessage,
  type RunNotes,
} from '@/lib/run-notes';
import { type SendResult, sentOrKept } from '@/lib/saved-inbox-writes';

const sendMessageKey = ['send-message'] as const;

type SendMessageMutation = Mutation<SendResult, Error, OutgoingMessage>;

const isShownAt = (variables: unknown, runIds: readonly string[]): boolean =>
  typeof variables === 'object' &&
  variables !== null &&
  runIds.some(
    (id) =>
      ('runId' in variables && variables.runId === id) ||
      ('shownRunId' in variables && variables.shownRunId === id),
  );

const lastSeen = (
  queryClient: QueryClient,
  runId: string,
): number | undefined => {
  const seen = queryClient.getQueryData<RunNotes>(runNotesKeys.forRun(runId));

  return seen && lastSeenIn(seen);
};

export function useSendMessage(): UseMutationResult<
  SendResult,
  Error,
  OutgoingMessage
> {
  const queryClient = useQueryClient();
  const stillOpen = useStillOpen();

  return useMutation({
    mutationKey: sendMessageKey,
    mutationFn: (message: OutgoingMessage) => {
      const { teamId, runId, body, attachments } = message;
      const { coAuthors, draftGeneration } = message;
      const after = lastSeen(queryClient, message.shownRunId ?? runId);

      return sentOrKept(
        queryClient,
        // A hold can stop a run, so it must not come late.
        after === undefined || message.stopsWork === true
          ? null
          : { ...message, kind: 'run-message', after, sentAt: Date.now() },
        async (sender) => {
          const { response } = await sendMessage({
            ...sender,
            path: { teamId, runId },
            body: { body, attachments, coAuthors, draftGeneration },
            throwOnError: true,
          });
          void refreshAfterWrite(queryClient, response, [
            ['inbox'],
            teamRunKeys.all,
            runNotesKeys.all,
          ]);
        },
        { stillOpen, message },
      );
    },
    onSuccess: (sent) => {
      if (sent === 'confirmed' || sent === 'direct') {
        void countSentMessage();
      }
    },
  });
}

export type TaskRef = {
  readonly teamId: string;
  readonly taskId: string;
};

type TaskMessage = OutgoingMessage & {
  readonly taskId: string;
  readonly stationId: string;
};

export const startsTaskRunKey = ['starts-task-run'] as const;

export function useTriedToStartRun(taskId: string): boolean {
  return useMutationState({
    filters: {
      mutationKey: startsTaskRunKey,
      status: 'success',
      // A message that is kept for later tried nothing yet.
      predicate: ({ state }) =>
        state.data !== 'kept' && state.data !== 'refused',
    },
    select: (mutation: Mutation<unknown, Error, TaskRef>) =>
      mutation.state.variables?.taskId,
  }).includes(taskId);
}

export const refreshTask = (
  queryClient: QueryClient,
  teamId: string,
): Promise<void[]> =>
  Promise.all(
    [
      taskKeys.forTeam(teamId),
      teamRunKeys.all,
      runNotesKeys.all,
      ['inbox'],
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );

export function useSendTaskMessage(): UseMutationResult<
  SendResult,
  Error,
  TaskMessage
> {
  const queryClient = useQueryClient();
  const stillOpen = useStillOpen();

  return useMutation({
    mutationKey: startsTaskRunKey,
    mutationFn: (message: TaskMessage) => {
      const { teamId, taskId, runId, body, attachments } = message;
      const { coAuthors, draftGeneration } = message;
      const after = lastSeen(queryClient, message.shownRunId ?? runId);

      return sentOrKept(
        queryClient,
        after === undefined
          ? null
          : { ...message, kind: 'task-message', after, sentAt: Date.now() },
        async (sender) => {
          await sendTaskMessage({
            ...sender,
            path: { teamId, taskId },
            body: { body, attachments, coAuthors, draftGeneration },
            throwOnError: true,
          });
        },
        { stillOpen, message },
      );
    },
    onSuccess: (sent) => {
      if (sent === 'confirmed' || sent === 'direct') {
        void countSentMessage();
      }
    },
    onSettled: (_sent, _error, { teamId }) => refreshTask(queryClient, teamId),
  });
}

export function useMessagesInFlight(
  runIds: readonly string[],
): MessageInFlight[] {
  const kept = useInboxWrites().flatMap((each) =>
    (each.kind === 'run-message' || each.kind === 'task-message') &&
    isShownAt(each, runIds)
      ? [each]
      : [],
  );
  const sending = useMutationState({
    filters: {
      mutationKey: sendMessageKey,
      predicate: (mutation) =>
        (mutation.state.status === 'pending' ||
          mutation.state.data === 'direct') &&
        isShownAt(mutation.state.variables, runIds),
    },
    select: (mutation: SendMessageMutation) => ({
      ...required(mutation.state.variables),
      sentAt: mutation.state.submittedAt,
    }),
  });

  // A message that is saved is in both until its first try ends.
  return [
    ...sending.filter(
      (each) =>
        !kept.some(
          ({ runId, body, sentAt }) =>
            runId === each.runId && body === each.body && sentAt >= each.sentAt,
        ),
    ),
    ...kept,
  ];
}
