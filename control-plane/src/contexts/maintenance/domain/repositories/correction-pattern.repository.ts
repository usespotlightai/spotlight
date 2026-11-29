import type { CorrectionPattern } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CORRECTION_PATTERNS = Symbol('CORRECTION_PATTERNS');

export interface CorrectionPatternRepository {
  find(id: PatternId): Promise<CorrectionPattern | null>;
  ofLine(lineId: LineId): Promise<CorrectionPattern[]>;
  ofLineLocked(lineId: LineId): Promise<CorrectionPattern[]>;
  withKey(lineId: LineId, key: string): Promise<CorrectionPattern | null>;
  fixedIn(taskId: TaskId): Promise<CorrectionPattern | null>;
  withTask(taskId: TaskId): Promise<CorrectionPattern[]>;
  fixing(): Promise<CorrectionPattern[]>;
  add(pattern: CorrectionPattern): Promise<void>;
  save(pattern: CorrectionPattern): Promise<void>;
  ofTeam(teamId: TeamId): Promise<CorrectionPattern[]>;
  ofWorkspace(workspaceId: WorkspaceId): Promise<CorrectionPattern[]>;
}
