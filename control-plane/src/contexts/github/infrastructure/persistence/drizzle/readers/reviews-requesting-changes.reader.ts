import type { PastReviewRef } from '@github/application/ports/past-reviews.port';
import type { ReviewsRequestingChangesPort } from '@github/application/ports/reviews-requesting-changes.port';
import { githubPullRequest } from '@github/infrastructure/persistence/drizzle/schemas/pull-request.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { sql } from 'drizzle-orm';

const REQUESTING_CHANGES = JSON.stringify([{ state: 'changes-requested' }]);

@Injectable()
export class DrizzleReviewsRequestingChanges implements ReviewsRequestingChangesPort {
  constructor(private readonly context: DrizzleContext) {}

  async between(
    after: Date | null,
    before: Date,
  ): Promise<readonly PastReviewRef[]> {
    const rows = await this.context.db
      .select({
        workspaceId: githubPullRequest.workspaceId,
        url: githubPullRequest.url,
        reviews: githubPullRequest.reviews,
      })
      .from(githubPullRequest)
      .where(sql`${githubPullRequest.reviews} @> ${REQUESTING_CHANGES}::jsonb`);

    return rows.flatMap((row) =>
      row.reviews.flatMap((each) => {
        const at = each.at === null ? null : new Date(each.at);

        return each.state === 'changes-requested' &&
          !each.byBot &&
          at !== null &&
          (after === null || at.getTime() > after.getTime()) &&
          at.getTime() < before.getTime()
          ? [
              {
                workspaceId: WorkspaceId.of(row.workspaceId),
                pullRequest: PullRequestUrl.of(row.url),
                reviewId: each.id,
                at,
              },
            ]
          : [];
      }),
    );
  }
}
