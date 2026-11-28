import { CorrectionPattern } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const memberOf = (id: string, task: string, at: Date) => ({
  correctionId: CorrectionId.of(id),
  taskId: TaskId.of(task),
  stationId: StationId.of('station_build'),
  at,
});

export const aFiledPattern = (id: string, at: Date): CorrectionPattern =>
  CorrectionPattern.started({
    id: PatternId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    key: `key-of-${id}`,
    summary: 'Agents forget the null check on optional settings',
    type: 'codebase',
    member: memberOf(`${id}_1`, 'task_1', at),
    surfaces: true,
  })
    .joined(memberOf(`${id}_2`, 'task_1', at), true)
    .joined(memberOf(`${id}_3`, 'task_2', at), true)
    .filed({ kind: 'task', taskId: TaskId.of(`fix_${id}`) }, at);

export const aFixingPattern = (id: string, at: Date): CorrectionPattern =>
  aFiledPattern(id, at).followed([{ merged: true, closed: true }], at);
