import type { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';

// The comments that answered this one on GitHub before Spotlight knew it there, with the answers they got since, now in its thread.
export const earlyAnswersTo = (
  answered: ReviewComment,
  onTask: readonly ReviewComment[],
): readonly ReviewComment[] => {
  const { github } = answered;

  if (github === null) {
    return [];
  }

  const answers = onTask.filter((each) => each.answersOnGitHub === github.id);

  return onTask
    .filter((each) =>
      answers.some((answer) => answer.threadRoot.equals(each.threadRoot)),
    )
    .map((each) => each.threadedUnder(answered));
};
