import type { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';

// The comments that answered this one on GitHub before Spotlight knew it there, with the answers they got since, now in its thread. Each answer comes after those it got: they are found through it, so when only some are saved, the rest are found again.
export const earlyAnswersTo = (
  answered: ReviewComment,
  onTask: readonly ReviewComment[],
): readonly ReviewComment[] =>
  onTask
    .filter((each) => each.awaits(answered))
    .flatMap((answer) => {
      const threaded = answer.threadedUnder(answered);

      return [
        ...onTask
          .filter((each) => each.replyTo?.equals(answer.id))
          .map((each) => each.movedWith(threaded)),
        threaded,
      ];
    });
