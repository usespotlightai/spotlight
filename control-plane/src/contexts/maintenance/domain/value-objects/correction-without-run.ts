import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Why a correction counts for no run: no run ended at the agent commit it was on, none came before it, or the station of the run that did the work is deleted and its line is deleted too or was not stored with the run.
export const WITHOUT_RUN_REASONS = [
  'unknown-commit',
  'no-run-before',
  'line-gone',
] as const;

export type WithoutRunReason = (typeof WITHOUT_RUN_REASONS)[number];

// A correction no run of its task could take, kept with why so the line still counts it.
export interface CorrectionWithoutRun {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly taskId: TaskId;
  readonly source: CorrectionSource;
  readonly key: string;
  readonly reviewedHead: string | null;
  readonly reason: WithoutRunReason;
  readonly at: Date;
}
