import { ReviewerAvatar } from '@/components/features/review/ReviewerAvatar';
import { Collapsible } from '@/components/shared/Collapsible';
import { Composer } from '@/components/shared/form/Composer';
import { useDraftReviewComment } from '@/hooks/api/useDraftReviewComment';
import { t } from '@/lib/i18n';
import { linesOf, type ReviewSpot } from '@/lib/review';
import { useReviewing } from '@/lib/review-context';

type NewReviewCommentProps = {
  spot: ReviewSpot;
  open: boolean;
};

export function NewReviewComment({ spot, open }: NewReviewCommentProps) {
  const reviewing = useReviewing();
  const draft = useDraftReviewComment();

  if (!reviewing) {
    return null;
  }

  return (
    <Collapsible
      open={open}
      appear={reviewing.composerAppears}
      className="px-3 py-2 font-sans"
    >
      <Composer
        label={t('review.newReviewComment.commentOnSpot', {
          lines: linesOf(spot),
        })}
        submitLabel={t('review.newReviewComment.addToReview')}
        placeholder={t('review.newReviewComment.leaveAComment')}
        avatar={<ReviewerAvatar />}
        pending={draft.isPending}
        onCancel={() => reviewing.compose(null)}
        onSubmit={(body) =>
          draft.mutate(
            {
              teamId: reviewing.teamId,
              taskId: reviewing.taskId,
              repository: reviewing.repository,
              body,
              on: spot,
            },
            { onSuccess: () => reviewing.compose(null) },
          )
        }
      />
    </Collapsible>
  );
}
