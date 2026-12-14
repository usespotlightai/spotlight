import type { RunnerSlotsPort } from '@replays/application/ports/runner-slots.port';
import type { RunnerReadinessPort } from '@runners/application/ports/runner-readiness.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class RunnerSlots implements RunnerSlotsPort {
  constructor(
    private readonly readiness: Pick<RunnerReadinessPort, 'hostCapacity'>,
  ) {}

  of(workspaceId: WorkspaceId): Promise<number | null> {
    return this.readiness.hostCapacity(workspaceId);
  }
}
