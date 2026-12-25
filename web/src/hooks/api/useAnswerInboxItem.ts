import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { inboxKeys } from '@/hooks/api/useInbox';
import { runNotesKeys } from '@/hooks/api/useRunNotes';
import { teamRunKeys } from '@/hooks/api/useTeamRuns';
import { useStillOpen } from '@/hooks/useStillOpen';
import { answerInboxItem } from '@/lib/api';
import type { ApprovalInput } from '@/lib/approval';
import type { Attachment } from '@/lib/attachment';
import type { NewInboxWrite } from '@/lib/inbox-writes';
import { refreshAfterWrite } from '@/lib/live-writes';
import { type SendResult, sentOrKept } from '@/lib/saved-inbox-writes';

type AnswerInboxItemInput = {
  slug: string;
  itemId: string;
  // An answer without it is never sent late, because nothing could keep its order.
  taskId?: string;
  body: string;
  attachments: string[];
  approve?: boolean;
  ask?: number;
  inputs?: readonly ApprovalInput[];
  coAuthors?: string[];
  draftGeneration?: number;
  files?: Attachment[];
  // The last note that the person saw. An answer without it is never sent late.
  after?: number;
};

// A decision allows something to happen, so it must not be sent late.
const keepable = (input: AnswerInboxItemInput): NewInboxWrite | null => {
  const { slug, itemId, taskId, body, attachments, files = [] } = input;
  const { after, approve, coAuthors, draftGeneration } = input;

  return approve !== undefined || after === undefined || taskId === undefined
    ? null
    : {
        kind: 'answer',
        slug,
        itemId,
        taskId,
        body,
        attachments,
        files,
        after,
        coAuthors,
        draftGeneration,
        sentAt: Date.now(),
      };
};

export function useAnswerInboxItem(): UseMutationResult<
  SendResult,
  Error,
  AnswerInboxItemInput
> {
  const queryClient = useQueryClient();
  const stillOpen = useStillOpen();

  return useMutation({
    mutationFn: (input: AnswerInboxItemInput) => {
      const { slug, itemId, body, attachments, approve, ask, inputs } = input;
      const { coAuthors, draftGeneration } = input;

      return sentOrKept(
        queryClient,
        keepable(input),
        async (sender) => {
          const { response } = await answerInboxItem({
            ...sender,
            path: { slug, itemId },
            body: {
              body,
              attachments,
              coAuthors,
              draftGeneration,
              ...(approve === undefined ? {} : { approve }),
              ...(ask === undefined ? {} : { ask }),
              ...(inputs ? { inputs: [...inputs] } : {}),
            },
            throwOnError: true,
          });
          await refreshAfterWrite(queryClient, response, [
            inboxKeys.forWorkspace(slug),
            runNotesKeys.all,
            teamRunKeys.all,
          ]);
        },
        { stillOpen, message: { body, files: input.files ?? [] } },
      );
    },
  });
}
