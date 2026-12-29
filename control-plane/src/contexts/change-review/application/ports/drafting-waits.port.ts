import type { StackWaitDto } from '@change-review/application/dto/change-stack.dto';
import type { DraftingRound } from '@change-review/domain/value-objects/drafting-round.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const DRAFTING_WAITS = Symbol('DRAFTING_WAITS');

/** Why a session has no runner yet. How long its stack waits for that is not the session's to say. */
export type SessionWaitDto = Omit<StackWaitDto, 'stopsAt'>;

export interface DraftingWaitsPort {
  /** Why the run of the session that drafts in this round waits for a runner, null once a runner took it. */
  of(
    workspaceId: WorkspaceId,
    round: DraftingRound,
  ): Promise<SessionWaitDto | null>;
}
