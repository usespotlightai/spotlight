import type { FixProofConclusion } from '@maintenance/domain/services/fix-proof';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const FIX_CHECKS = Symbol('MAINTENANCE_FIX_CHECKS');

export interface FixCheck {
  readonly name: string;
  readonly head: string;
  readonly conclusion: FixProofConclusion;
  readonly title: string;
  readonly summary: string;
}

/** The pull requests of a maintenance fix where people merge it: their heads, and the check that shows Spotlight's verdict on a head. */
export interface FixChecksPort {
  // The commit at the head of an open pull request, or null once it is closed or merged.
  openHeadOf(
    workspaceId: WorkspaceId,
    pullRequest: string,
  ): Promise<string | null>;

  publish(
    workspaceId: WorkspaceId,
    pullRequest: string,
    check: FixCheck,
  ): Promise<void>;
}
