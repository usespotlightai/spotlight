import { BRANCH_ACTIVITY } from '@github/application/ports/branch-activity.port';
import { BRANCH_PUSHES } from '@github/application/ports/branch-pushes.port';
import { CHECK_RUNS } from '@github/application/ports/check-runs.port';
import { GITHUB_APP } from '@github/application/ports/github-app.port';
import { GITHUB_MENTIONS } from '@github/application/ports/github-mentions.port';
import { GITHUB_WEBHOOKS } from '@github/application/ports/github-webhooks.port';
import { INSTALLATION_PERMISSIONS } from '@github/application/ports/installation-permissions.port';
import { MISSED_HOOK_DELIVERIES } from '@github/application/ports/missed-hook-deliveries.port';
import { PAST_REVIEWS } from '@github/application/ports/past-reviews.port';
import { PULL_REQUEST_COMMENTS } from '@github/application/ports/pull-request-comments.port';
import { PULL_REQUEST_REACTIONS } from '@github/application/ports/pull-request-reactions.port';
import { PULL_REQUEST_RECONCILIATION } from '@github/application/ports/pull-request-reconciliation.port';
import { PULL_REQUEST_REVIEWS } from '@github/application/ports/pull-request-reviews.port';
import { PULL_REQUEST_SUMMARIES } from '@github/application/ports/pull-request-summaries.port';
import { PULL_REQUESTS } from '@github/application/ports/pull-request.port';
import { REPOSITORY_ACCESS } from '@github/application/ports/repository-access.port';
import { REPOSITORY_CONTENTS } from '@github/application/ports/repository-contents.port';
import { REPOSITORY_GIT } from '@github/application/ports/repository-git.port';
import { REPOSITORY_SETTINGS } from '@github/application/ports/repository-settings.port';
import { REPOSITORY_VISIBILITY } from '@github/application/ports/repository-visibility.port';
import { REVIEW_COMMENTS } from '@github/application/ports/review-comments.port';
import { REVIEW_DISMISSALS } from '@github/application/ports/review-dismissals.port';
import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import { GITHUB_CONTROLLERS, GITHUB_PROVIDERS } from '@github/github.wiring';
import { IdentityModule } from '@identity/identity.module';
import { Module } from '@nestjs/common';

@Module({
  imports: [IdentityModule],
  controllers: [...GITHUB_CONTROLLERS],
  providers: [...GITHUB_PROVIDERS],
  exports: [
    WORKSPACE_CONNECTIONS,
    REPOSITORY_ACCESS,
    INSTALLATION_PERMISSIONS,
    REPOSITORY_GIT,
    REPOSITORY_CONTENTS,
    PULL_REQUESTS,
    BRANCH_ACTIVITY,
    BRANCH_PUSHES,
    REPOSITORY_SETTINGS,
    REPOSITORY_VISIBILITY,
    PULL_REQUEST_COMMENTS,
    PULL_REQUEST_REACTIONS,
    PULL_REQUEST_REVIEWS,
    PULL_REQUEST_SUMMARIES,
    PULL_REQUEST_RECONCILIATION,
    MISSED_HOOK_DELIVERIES,
    REVIEW_COMMENTS,
    REVIEW_DISMISSALS,
    PAST_REVIEWS,
    CHECK_RUNS,
    GITHUB_APP,
    GITHUB_MENTIONS,
    GITHUB_WEBHOOKS,
  ],
})
export class GitHubModule {}
