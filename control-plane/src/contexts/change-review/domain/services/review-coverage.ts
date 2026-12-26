import type { ReviewVerdict } from '@change-review/domain/aggregates/review.aggregate';
import type { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';

export interface CoveredReview {
  readonly verdict: ReviewVerdict;
  readonly body: string;
  /** The commit it covers; none where Spotlight does not know which. */
  readonly commit: CommitSha | null;
}

export interface ReviewOnCommit {
  readonly verdict: ReviewVerdict;
  readonly body: string;
  readonly commit: CommitSha;
  /** The commit it goes on where the pull request no longer has the other one. */
  readonly otherwiseOn: CommitSha | null;
  /** Whether its comments go on their lines. Those lines are lines of the head. */
  readonly placesLines: boolean;
}

const saying = (notice: string, body: string): string =>
  [notice, body].filter(Boolean).join('\n\n');

const approvesEarlier = (commit: CommitSha, head: CommitSha): string =>
  `**Approves commit \`${commit.short}\`.** The pull request is now at \`${head.short}\`, which this review doesn’t cover, so Spotlight posted it as a comment and not as an approval.`;

const APPROVES_UNKNOWN =
  '**Approves.** Spotlight doesn’t know which commit this review covers, so it posted it as a comment and not as an approval.';

const coversEarlier = (commit: CommitSha, head: CommitSha): string =>
  `This review covers commit \`${commit.short}\`. The pull request is now at \`${head.short}\`.`;

/** What goes to a pull request that is at this head. An approval goes only to the commit it covers. */
export const reviewOn = (
  head: CommitSha,
  { verdict, body, commit }: CoveredReview,
): ReviewOnCommit => {
  const approves = verdict === 'approve';

  if (commit && !commit.equals(head)) {
    return {
      verdict: approves ? 'comment' : verdict,
      body: saying(
        approves ? approvesEarlier(commit, head) : coversEarlier(commit, head),
        body,
      ),
      commit,
      otherwiseOn: head,
      placesLines: false,
    };
  }

  const unknown = approves && !commit;

  return {
    verdict: unknown ? 'comment' : verdict,
    body: unknown ? saying(APPROVES_UNKNOWN, body) : body,
    commit: head,
    otherwiseOn: null,
    placesLines: true,
  };
};
