import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** GitHub would not run again the checks it failed before they started, so the change gets them back. */
export class ChecksRerunRefused implements DomainEvent {
  readonly kind = 'pull-request.checks-rerun-refused';

  constructor(
    readonly workspaceId: WorkspaceId,
    readonly pullRequest: PullRequestUrl,
    readonly repository: Repository,
    readonly branch: string | null,
    readonly checks: readonly string[],
  ) {}
}
