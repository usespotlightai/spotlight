import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A finished search's reopened gate replayed its new tasks, or its wait ran out: it picks now. Or it was stopped, and has declined.
export class SearchGateSettled implements DomainEvent {
  readonly kind = 'search.gate-settled';

  constructor(
    readonly searchId: SearchId,
    readonly workspaceId: WorkspaceId,
  ) {}
}
