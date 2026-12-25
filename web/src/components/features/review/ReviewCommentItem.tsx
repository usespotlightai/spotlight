import { useState } from 'react';

import { ReviewCommentState } from '@/components/features/review/ReviewCommentState';
import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { SpotlightAvatar } from '@/components/shared/avatar/SpotlightAvatar';
import { Collapsible } from '@/components/shared/Collapsible';
import { Composer } from '@/components/shared/form/Composer';
import { useDeleteReviewComment } from '@/hooks/api/useDeleteReviewComment';
import { useEditReviewComment } from '@/hooks/api/useEditReviewComment';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { routeOf, type ReviewComment, whoWrote } from '@/lib/review';
import { useReviewing } from '@/lib/review-context';
import { since } from '@/lib/since';

const ACTION =
  'relative rounded text-muted-foreground text-xs outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1.5 pointer-coarse:after:-inset-y-2';

type ReviewCommentItemProps = {
  comment: ReviewComment;
  first: boolean;
  onLeaving?: (leaving: boolean) => void;
};

export function ReviewCommentItem({
  comment,
  first,
  onLeaving,
}: ReviewCommentItemProps) {
  const reviewing = useReviewing();
  const [editing, setEditing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const edit = useEditReviewComment();
  const remove = useDeleteReviewComment();

  if (!reviewing) {
    return null;
  }

  const at = {
    teamId: reviewing.teamId,
    taskId: reviewing.taskId,
    commentId: comment.id,
  };

  const leave = (going: boolean) => {
    setLeaving(going);
    onLeaving?.(going);
  };

  return (
    <li>
      <Collapsible
        open={!leaving}
        appear={false}
        className={first ? undefined : 'pt-3'}
      >
        <div className="flex gap-2.5">
          <div className="flex h-5 shrink-0 items-center">
            {comment.isAgentAuthored ? (
              <SpotlightAvatar />
            ) : (
              <PersonAvatar
                person={{
                  name: comment.authorName,
                  image: comment.authorImage,
                }}
                className="size-5"
              />
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex h-5 items-center gap-2 text-xs">
              <span className="font-medium text-foreground">
                {whoWrote(comment)}
              </span>
              <span className="text-faint">
                {nonEmpty(comment.editedAt)
                  ? t('review.reviewCommentItem.createdAndEdited', {
                      createdAt: since(comment.createdAt),
                    })
                  : since(comment.createdAt)}
              </span>
              <ReviewCommentState
                comment={comment}
                route={routeOf(reviewing.review, comment.repository)}
              />
            </div>

            {editing ? (
              <Composer
                label={t('review.reviewCommentItem.editTheComment')}
                submitLabel={t('review.reviewCommentItem.save')}
                placeholder={t('review.reviewCommentItem.leaveAComment')}
                initial={comment.body}
                pending={edit.isPending}
                onCancel={() => setEditing(false)}
                onSubmit={(body) =>
                  edit.mutate(
                    { ...at, body },
                    { onSuccess: () => setEditing(false) },
                  )
                }
              />
            ) : (
              <p className="whitespace-pre-wrap break-words text-foreground text-sm leading-5">
                {comment.body}
              </p>
            )}

            {comment.viewerIsAuthor && !editing && (
              <div className="flex gap-3">
                <button
                  type="button"
                  className={ACTION}
                  onClick={() => setEditing(true)}
                >
                  {t('review.reviewCommentItem.edit')}
                </button>
                <button
                  type="button"
                  className={ACTION}
                  disabled={remove.isPending}
                  onClick={() => {
                    leave(true);
                    remove.mutate(at, { onError: () => leave(false) });
                  }}
                >
                  {t('review.reviewCommentItem.delete')}
                </button>
              </div>
            )}
          </div>
        </div>
      </Collapsible>
    </li>
  );
}
