import type { Run } from '@runs/domain/aggregates/run.aggregate';
import type { WorkingCopyArchive } from '@runs/domain/aggregates/working-copy-archive.aggregate';
import type { RequesterOwner } from '@runs/domain/value-objects/run-requester.vo';
import type { RunTurnState } from '@runs/domain/value-objects/run-turn.vo';
import type { QueuedRunWait } from '@runs/domain/value-objects/run-waiting';
import type { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const RUN_FACTS_READER = Symbol('RUN_FACTS_READER');

// As much of a queued run as tells whether and why it waits.
export interface QueuedRun {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
  readonly harness: HarnessId;
  readonly queuedAt: Date;
  readonly reserved: boolean;
  readonly provisioning: Provisioning;
}

export interface RunFactsReaderPort {
  runs(ids: readonly RunId[]): Promise<readonly Run[]>;

  // The queued ones of these runs, without their specs and extensions.
  queued(ids: readonly RunId[]): Promise<readonly QueuedRun[]>;

  // Why Spotlight provisions no runner for these runs, as it last noted it.
  waits(
    ids: readonly RunId[],
  ): Promise<readonly (QueuedRunWait & { readonly runId: RunId })[]>;

  archives(
    ids: readonly WorkingCopyArchiveId[],
  ): Promise<readonly WorkingCopyArchive[]>;

  /** The newest run of the team that the requester owner ordered and that completed, or null. */
  newestCompletedOfTeam(team: TeamId, owner: string): Promise<RunId | null>;

  /** The run, other than the one named, that last ended on the working copy before then and kept it for later runs. */
  lastToLeave(
    workspace: WorkspaceId,
    key: WorkingCopyKey,
    before: Date,
    other: RunId,
  ): Promise<RunId | null>;

  /** The newest completed archive granted to the run, or null when it completed none. */
  newestArchiveOf(run: RunId): Promise<WorkingCopyArchive | null>;

  turnsSuspendedBefore(
    owner: RequesterOwner,
    turn: RunTurnState,
    before: Date,
    after: { readonly suspendedAt: Date; readonly id: RunId } | null,
    max: number,
  ): Promise<readonly Run[]>;
}
