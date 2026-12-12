import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class SearchCandidatePicked implements DomainEvent {
  readonly kind = 'search.candidate-picked';

  constructor(
    readonly searchId: SearchId,
    readonly workspaceId: WorkspaceId,
    readonly candidateId: CandidateId,
    // A person who took a candidate the search left to a person; absent when Spotlight picked.
    readonly by?: ChangeActor,
  ) {}
}
