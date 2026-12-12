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
    // The head as pushed was read merging, so the base's later work made it conflict (#1366); else it conflicted as pushed, or was not read since.
    readonly baseMoved: boolean,
    readonly at: Date,
  ) {}
}
