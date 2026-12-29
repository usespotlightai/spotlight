import { ReviewerAvatar } from '@/components/features/review/ReviewerAvatar';
import { Collapsible } from '@/components/shared/Collapsible';
import { Composer } from '@/components/shared/form/Composer';
import { useDraftReviewComment } from '@/hooks/api/useDraftReviewComment';
import { t } from '@/lib/i18n';
import { commentText } from '@/lib/kept-texts';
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
        label={t('review.newReviewComment.label', {
          lines: linesOf(spot),
        })}
        keepAs={commentText(reviewing.repository, spot)}
        submitLabel={t('review.newReviewComment.submit')}
        placeholder={t('review.newReviewComment.placeholder')}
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
