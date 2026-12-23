import type { RunWaitFact } from '@runs/application/ports/run-facts.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const JUDGING_WAITS = Symbol('REPLAYS_JUDGING_WAITS');

export interface JudgingWaitsPort {
  /** Why the queued sessions that judge these runs wait, one for each session that waits. */
  of(
    workspaceId: WorkspaceId,
    judged: readonly RunId[],
  ): Promise<readonly RunWaitFact[]>;
}
