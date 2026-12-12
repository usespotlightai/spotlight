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
    // The base took work after the head was pushed (#1351): the conflict is no fault of the run that pushed it. Else the head conflicted as pushed, from a stale cut of the base.
    readonly baseMoved: boolean,
    readonly at: Date,
  ) {}
}
