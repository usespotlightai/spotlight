import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { reviewKeys } from '@/hooks/api/useTaskReview';
import { draftReviewComment } from '@/lib/api';
import { type CommentPlace, commentText, useKeptTexts } from '@/lib/kept-texts';
import { nonEmpty } from '@/lib/non-empty';

type DraftReviewCommentInput = {
  teamId: string;
  taskId: string;
  repository: string | null;
  body: string;
  on: CommentPlace;
};

export function useDraftReviewComment(): UseMutationResult<
  void,
  Error,
  DraftReviewCommentInput
> {
  const queryClient = useQueryClient();
  const kept = useKeptTexts();

  return useMutation({
    mutationFn: async ({
      teamId,
      taskId,
      repository,
      body,
      on,
    }: DraftReviewCommentInput) => {
      await draftReviewComment({
        path: { teamId, taskId },
        body: {
          body,
          ...on,
          ...(nonEmpty(repository) ? { repository } : {}),
        },
        throwOnError: true,
      });
    },

    onSuccess: (_, { taskId, repository, on }) => {
      kept?.delete(commentText(repository, on));

      return queryClient.invalidateQueries({
        queryKey: reviewKeys.forTask(taskId),
      });
    },
  });
}
