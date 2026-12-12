import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PullRequestConflicted implements DomainEvent {
  readonly kind = 'pull-request.conflicted';

  constructor(
    readonly workspaceId: WorkspaceId,
    readonly pullRequest: PullRequestUrl,
    readonly repository: Repository,
    readonly branch: string | null,
    readonly base: string,
    // By commit order, the base took work under the head after it was pushed (#1366); else it conflicted as pushed, or GitHub's activity did not say.
    readonly baseMoved: boolean,
    readonly at: Date,
  ) {}
}
