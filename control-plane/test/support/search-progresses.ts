import type { SearchProgress } from '@maintenance/application/ports/routes.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { INestApplication } from '@nestjs/common';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

let merges = 0;

// Where a fake station search is, for the routes of maintenance: searching until a test sets it, or merges the config change it proposed.
export class SearchProgresses {
  #now: SearchProgress = { state: 'searching' };

  readonly progress = async (): Promise<SearchProgress> => this.#now;

  set(progress: SearchProgress): void {
    this.#now = progress;
  }

  // The config pull request the search proposed merged at `at`, and maintenance heard it, as when replays publishes it.
  async merged(
    app: INestApplication,
    workspaceId: WorkspaceId,
    at: Date,
  ): Promise<void> {
    merges += 1;
    this.#now = {
      state: 'proposed',
      pullRequest: {
        state: 'merged',
        url: PullRequestUrl.of(`https://github.com/acme/config/pull/${merges}`),
        repository: 'acme/config',
        path: 'teams/core/delivery.tf',
        mergedAt: at,
        basedOn: null,
        fingerprint: null,
        appliedAt: null,
        revert: null,
      },
    };

    try {
      await app.get(FollowThrough).searchSettled(workspaceId);
    } finally {
      this.#now = { state: 'searching' };
    }
  }
}
