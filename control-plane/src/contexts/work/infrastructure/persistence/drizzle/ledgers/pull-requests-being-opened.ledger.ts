import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { PullRequestsBeingOpenedPort } from '@work/application/ports/pull-requests-being-opened.port';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import { PullRequestBeingOpened } from '@work/domain/value-objects/pull-request-being-opened.vo';
import { pullRequestBeingOpened } from '@work/infrastructure/persistence/drizzle/schemas/pull-request-being-opened.schema';
import { and, desc, eq, lte } from 'drizzle-orm';

@Injectable()
export class DrizzlePullRequestsBeingOpened implements PullRequestsBeingOpenedPort {
  constructor(private readonly context: DrizzleContext) {}

  async begin(opening: PullRequestBeingOpened): Promise<void> {
    const { since } = opening;

    await this.context.db
      .delete(pullRequestBeingOpened)
      .where(
        lte(
          pullRequestBeingOpened.since,
          PullRequestBeingOpened.outdatedBefore(since),
        ),
      );
    await this.context.db.insert(pullRequestBeingOpened).values({
      id: opening.id,
      workspaceId: opening.workspaceId.value,
      repository: opening.repository.value.toLowerCase(),
      branch: opening.branch.value,
      since,
    });
  }

  async newestOn(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: Branch,
  ): Promise<PullRequestBeingOpened | null> {
    const row = firstOf(
      await this.context.db
        .select({
          id: pullRequestBeingOpened.id,
          since: pullRequestBeingOpened.since,
        })
        .from(pullRequestBeingOpened)
        .where(
          and(
            eq(pullRequestBeingOpened.workspaceId, workspaceId.value),
            eq(
              pullRequestBeingOpened.repository,
              repository.value.toLowerCase(),
            ),
            eq(pullRequestBeingOpened.branch, branch.value),
          ),
        )
        .orderBy(desc(pullRequestBeingOpened.since))
        .limit(1),
    );

    return row
      ? PullRequestBeingOpened.rehydrate({
          id: row.id,
          workspaceId,
          repository,
          branch,
          since: row.since,
        })
      : null;
  }

  async end(opening: PullRequestBeingOpened): Promise<void> {
    await this.context.db
      .delete(pullRequestBeingOpened)
      .where(eq(pullRequestBeingOpened.id, opening.id));
  }
}
