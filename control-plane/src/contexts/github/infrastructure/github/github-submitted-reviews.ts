import type { PastReview } from '@github/application/ports/past-reviews.port';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import type { SubmittedReviewsPort } from '@github/application/ports/submitted-reviews.port';
import { AuthorAssociation } from '@github/domain/value-objects/author-association.vo';
import type { ReviewState } from '@github/domain/value-objects/review-state.vo';
import { answered, call } from '@github/infrastructure/github/github.rest';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const NOT_FOUND = 404;

const STATES: ReadonlyMap<string, ReviewState> = new Map([
  ['APPROVED', 'approved'],
  ['CHANGES_REQUESTED', 'changes-requested'],
  ['COMMENTED', 'commented'],
]);

interface Listed {
  readonly state?: string;
  readonly body?: string | null;
  readonly user?: { readonly login?: string; readonly type?: string } | null;
  readonly author_association?: string;
  readonly submitted_at?: string | null;
  readonly commit_id?: string | null;
}

const dateOf = (raw: string | null | undefined): Date | null => {
  const date = nonEmpty(raw) ? new Date(raw) : null;

  return date && !Number.isNaN(date.getTime()) ? date : null;
};

// Read as the webhook parser reads a submitted review.
export const pastReviewOf = (listed: Listed): PastReview | null => {
  const state = STATES.get(listed.state?.toUpperCase() ?? '');

  return state
    ? {
        state,
        body: listed.body ?? '',
        login: nonEmpty(listed.user?.login) ? listed.user.login : null,
        byBot: listed.user?.type === 'Bot',
        outside: AuthorAssociation.of(listed.author_association ?? null)
          .isOutside,
        submittedAt: dateOf(listed.submitted_at),
        commitId: nonEmpty(listed.commit_id) ? listed.commit_id : null,
      }
    : null;
};

export class GitHubSubmittedReviews implements SubmittedReviewsPort {
  constructor(private readonly access: RepositoryAccessPort) {}

  async submitted(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    reviewId: number,
  ): Promise<PastReview | null> {
    const repository = pullRequest.repository;
    const number = pullRequest.number;

    if (!repository || number === null) {
      return null;
    }

    const { password } = await this.access.credential(workspaceId);
    const response = await call(
      `/repos/${repository.owner}/${repository.name}/pulls/${number}/reviews/${reviewId}`,
      password,
    );

    if (response.status === NOT_FOUND) {
      return null;
    }

    return pastReviewOf(
      await answered<Listed>(
        response,
        `GitHub would not return review ${reviewId} of ${pullRequest.value}`,
      ),
    );
  }
}
