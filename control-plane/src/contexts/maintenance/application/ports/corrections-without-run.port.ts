import type { CorrectionWithoutRun } from '@maintenance/domain/value-objects/correction-without-run';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CORRECTIONS_WITHOUT_RUN = Symbol(
  'MAINTENANCE_CORRECTIONS_WITHOUT_RUN',
);

// What removes them: an erasure, or the correction recorded on a run after all.
export type CorrectionsWithoutRunOf =
  | { readonly lineId: LineId }
  | { readonly teamId: TeamId }
  | { readonly workspaceId: WorkspaceId }
  | { readonly taskId: TaskId; readonly key?: string };

// The corrections no run could take, kept with why so the line still counts them.
export interface CorrectionsWithoutRunPort {
  // Keeps one, once per task and key.
  add(said: CorrectionWithoutRun): Promise<void>;
  countOnLine(lineId: LineId, from: Date, to: Date): Promise<number>;
  // Whether one of the workspace's tasks keeps one with this key, as a review's.
  keptIn(workspaceId: WorkspaceId, key: string): Promise<boolean>;
  remove(of: CorrectionsWithoutRunOf): Promise<void>;
}
