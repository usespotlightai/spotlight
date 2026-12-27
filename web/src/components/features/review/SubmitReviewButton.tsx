import { useState } from 'react';

import { FieldTextarea } from '@/components/shared/form/FieldTextarea';
import { RadioRow } from '@/components/shared/form/RadioRow';
import { Translated } from '@/components/shared/Translated';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { useSubmitReview } from '@/hooks/api/useSubmitReview';
import { t } from '@/lib/i18n';
import {
  drafts,
  type PullRequestRoute,
  type ReviewVerdict,
  routeOf,
  VERDICTS,
} from '@/lib/review';
import { type Reviewing, useReviewing } from '@/lib/review-context';

type ReviewedChange = Pick<Reviewing, 'changeStack' | 'repository'>;

const LANDS_ON: Record<PullRequestRoute, (count: number) => string> = {
  routed: (count) =>
    t('review.submitReviewButton.destination.routed', { count }),
  waiting: (count) =>
    t('review.submitReviewButton.destination.waiting', { count }),
  ambiguous: () => t('review.submitReviewButton.destination.ambiguous'),
};

type SubmitReviewButtonProps = {
  /** Whether the change on the page can be reviewed yet. A dialog that is open stays open while a newer one is prepared. */
  ready: boolean;
  /** Whether a newer change is there while the page still shows the one the person reads. */
  newer: boolean;
};

export function SubmitReviewButton({ ready, newer }: SubmitReviewButtonProps) {
  const reviewing = useReviewing();
  // The change that was on the page when the dialog opened. The page can show a newer one before the person submits.
  const [openedOn, setOpenedOn] = useState<ReviewedChange | null>(null);
  const [verdict, setVerdict] = useState<ReviewVerdict>('comment');
  const [body, setBody] = useState('');
  const submit = useSubmitReview();

  if (!reviewing || (!ready && !openedOn)) {
    return null;
  }

  const { changeStack, repository } = openedOn ?? reviewing;
  const pending = drafts(reviewing.review);
  const written = body.trim().length > 0 || pending > 0;
  const submittable = !submit.isPending && (verdict === 'approve' || written);

  const send = () =>
    submit.mutate(
      {
        teamId: reviewing.teamId,
        taskId: reviewing.taskId,
        repository,
        changeStack,
        verdict,
        body,
      },
      {
        onSuccess: () => {
          setOpenedOn(null);
          setBody('');
          setVerdict('comment');
        },
      },
    );

  return (
    <Popover
      open={openedOn !== null}
      onOpenChange={(open) =>
        setOpenedOn(open ? { changeStack, repository } : null)
      }
    >
      <PopoverTrigger
        render={
          <Button>
            <span>
              <Translated
                message="review.submitReviewButton.open"
                parts={{ review: <span className="@max-2xl/pane:sr-only" /> }}
              />
            </span>
            {pending > 0 && (
              <span className="rounded-full bg-primary-foreground/20 px-1.5 text-[11px] tabular-nums">
                {pending}
              </span>
            )}
          </Button>
        }
      />

      <PopoverContent
        align="end"
        className="flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-3 p-3"
      >
        <div className="flex flex-col gap-0.5">
          <h2 className="font-medium text-foreground text-sm">
            {t('review.submitReviewButton.title')}
          </h2>
          <p className="text-muted-foreground text-xs">
            {LANDS_ON[routeOf(reviewing.review, repository)](pending)}
          </p>
          <p role="status" className="text-foreground text-xs">
            {(newer || changeStack !== reviewing.changeStack) &&
              t('review.submitReviewButton.newerChange')}
          </p>
        </div>

        <FieldTextarea
          aria-label={t('review.submitReviewButton.summaryLabel')}
          placeholder={t('review.submitReviewButton.summaryPlaceholder')}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />

        <fieldset className="flex flex-col gap-1">
          <legend className="sr-only">
            {t('review.submitReviewButton.verdict')}
          </legend>
          {VERDICTS.map((each) => (
            <RadioRow
              key={each.id}
              name="verdict"
              value={each.id}
              checked={verdict === each.id}
              onChange={() => setVerdict(each.id)}
              description={each.description}
            >
              {each.label}
            </RadioRow>
          ))}
        </fieldset>

        <div className="flex items-center justify-end gap-2">
          <Button disabled={!submittable} onClick={send}>
            {t('review.submitReviewButton.submit')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
