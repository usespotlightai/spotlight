import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The judge's verdict on the work a first run people sent back submitted is in, or it could not be judged.
export class OwnWorkJudged implements DomainEvent {
  readonly kind = 'own-work.judged';

  constructor(
    readonly replayId: ReplayId,
    readonly workspaceId: WorkspaceId,
  ) {}
}
