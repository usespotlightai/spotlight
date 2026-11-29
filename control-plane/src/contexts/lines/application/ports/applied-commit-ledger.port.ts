import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface AppliedCommit {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly lineVersion: number;
  readonly stationIds: readonly StationId[];
  readonly commit: SourceCommit;
  readonly appliedAt: Date;
}

export type AppliedCommitScope =
  | { readonly kind: 'line'; readonly lineId: LineId }
  | {
      readonly kind: 'team';
      readonly workspaceId: WorkspaceId;
      readonly teamId: TeamId;
    }
  | { readonly kind: 'workspace'; readonly workspaceId: WorkspaceId };

export interface AppliedCommitLedgerPort {
  record(applied: AppliedCommit): Promise<void>;
  erase(scope: AppliedCommitScope): Promise<void>;
}
