import type { UnattributedReason } from '@maintenance/domain/services/producing-run';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A correction no run of its task could take, kept with why so the line still counts it.
export interface CorrectionWithoutRun {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly taskId: TaskId;
  readonly source: CorrectionSource;
  readonly key: string;
  readonly reviewedHead: string | null;
  readonly reason: UnattributedReason;
  readonly at: Date;
}

// What removes them: an erasure, or the correction recorded on a run after all.
export type CorrectionsWithoutRunOf =
  | { readonly lineId: LineId }
  | { readonly teamId: TeamId }
  | { readonly workspaceId: WorkspaceId }
  | { readonly taskId: TaskId; readonly key?: string };
