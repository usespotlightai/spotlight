import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The station's check on judged work a first run people sent back submitted ended after its verdict came back.
export class OwnWorkRechecked implements DomainEvent {
  readonly kind = 'own-work.rechecked';

  constructor(
    readonly replayId: ReplayId,
    readonly workspaceId: WorkspaceId,
  ) {}
}
