import { ReplyBox } from '@/components/features/review/ReplyBox';
import { ReviewCommentItem } from '@/components/features/review/ReviewCommentItem';
import { ThreadEntry } from '@/components/features/review/ThreadEntry';
import { SpotlightAvatar } from '@/components/shared/avatar/SpotlightAvatar';
import { useDraftReviewComment } from '@/hooks/api/useDraftReviewComment';
import { t } from '@/lib/i18n';
import { commentText } from '@/lib/kept-texts';
import { nonEmpty } from '@/lib/non-empty';
import { fileCommentsOf } from '@/lib/review';
import { useReviewing } from '@/lib/review-context';

type FileThreadProps = {
  path: string;
  note: string | null;
  replying: boolean;
  onReplying: (replying: boolean) => void;
};

export function FileThread({
  path,
  note,
  replying,
  onReplying,
}: FileThreadProps) {
  const reviewing = useReviewing();
  const draft = useDraftReviewComment();
  const comments = fileCommentsOf(reviewing?.review?.comments ?? [], path);

  if (!nonEmpty(note) && comments.length === 0 && !replying) {
    return null;
  }

  return (
    <div className="border-border border-b-[0.5px] px-3 py-2">
      <section
        aria-label={t('changes.fileThread.commentsLabel', { path })}
        className="flex flex-col gap-3 rounded-lg border-[0.5px] border-border bg-card p-3 font-sans shadow-xs"
      >
        {(nonEmpty(note) || comments.length > 0) && (
          <ol className="flex flex-col">
            {nonEmpty(note) && (
              <ThreadEntry avatar={<SpotlightAvatar />} author="Spotlight">
                <p className="whitespace-pre-wrap break-words text-foreground text-sm leading-5">
                  {note}
                </p>
              </ThreadEntry>
            )}

            {comments.map((comment, place) => (
              <ReviewCommentItem
                key={comment.id}
                comment={comment}
                first={!nonEmpty(note) && place === 0}
              />
            ))}
          </ol>
        )}

        {reviewing && (
          <ReplyBox
            label={
              nonEmpty(note)
                ? t('changes.fileThread.replyToSummary')
                : t('changes.fileThread.commentLabel', { path })
            }
            keepAs={commentText(reviewing.repository, { path })}
            open={replying}
            onOpenChange={onReplying}
            pending={draft.isPending}
            onSubmit={(body) =>
              draft.mutate(
                {
                  teamId: reviewing.teamId,
                  taskId: reviewing.taskId,
                  repository: reviewing.repository,
                  body,
                  on: { path },
                },
                { onSuccess: () => onReplying(false) },
              )
            }
          />
        )}
      </section>
    </div>
  );
}
