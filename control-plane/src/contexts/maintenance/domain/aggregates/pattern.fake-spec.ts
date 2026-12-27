import {
  Pattern,
  type PatternMember,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const memberOf = (
  id: string,
  task: string,
  at: Date,
): PatternMember => ({
  correctionId: CorrectionId.of(id),
  taskId: TaskId.of(task),
  stationId: StationId.of('station_build'),
  at,
  by: 'person' as const,
  revert: false,
});

export const aSurfacedPattern = (id: string, at: Date): Pattern =>
  Pattern.ofCorrection({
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
    .joined(memberOf(`${id}_3`, 'task_2', at), true);

export const aFiledPattern = (id: string, at: Date): Pattern =>
  aSurfacedPattern(id, at).filed(
    { kind: 'task', taskId: TaskId.of(`fix_${id}`) },
    at,
  );

export const aFixingPattern = (id: string, at: Date): Pattern =>
  aFiledPattern(id, at).followed([{ merged: true, closed: true }], at);

// A pattern whose fix merged and changed a skill of the line's station config.
export const aConfigFixPattern = (id: string, at: Date): Pattern =>
  aFiledPattern(id, at).followed([{ merged: true, closed: true }], at, [
    'skills/core/tidepool-conventions/SKILL.md',
  ]);

export const aSearchedPattern = (id: string, at: Date): Pattern =>
  Pattern.ofCorrection({
    id: PatternId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    key: `key-of-${id}`,
    summary: 'Agents polish out of order',
    type: 'station',
    member: memberOf(`${id}_1`, 'task_1', at),
    surfaces: true,
  })
    .joined(memberOf(`${id}_2`, 'task_1', at), true)
    .joined(memberOf(`${id}_3`, 'task_2', at), true)
    .filed({ kind: 'search' }, at);

// As stored before Spotlight kept the station of a search.
export const searchedBeforeStationsWereKept = (pattern: Pattern): Pattern =>
  Pattern.rehydrate({
    id: pattern.id,
    workspaceId: pattern.workspaceId,
    teamId: pattern.teamId,
    lineId: pattern.lineId,
    key: pattern.key,
    summary: pattern.summary,
    type: pattern.type,
    evidence: pattern.evidence,
    stage: pattern.stage,
    searchFix: pattern.searchFix,
    canaryVerdict: pattern.canaryVerdict,
    searchBlock: pattern.searchBlock,
    searchPullRequest: pattern.searchPullRequest,
    history: pattern.history,
    version: pattern.version,
    keptSearchStation: null,
  });
