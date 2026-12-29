import {
  Pattern,
  type PatternMember,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { maintenanceMeasures } from '@maintenance/domain/services/maintenance-measures';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-20T10:00:00.000Z');

let corrections = 0;

const member = (task: string): PatternMember => {
  corrections += 1;
  return {
    correctionId: CorrectionId.of(`corr_${corrections}`),
    taskId: TaskId.of(task),
    stationId: StationId.of('station_build'),
    at: NOW,
    by: 'person' as const,
    revert: false,
  };
};

const surfaced = (id: string) =>
  Pattern.ofCorrection({
    id: PatternId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    key: id,
    summary: 'Agents forget the null check on optional settings',
    type: 'codebase',
    member: member('task_1'),
    surfaces: true,
  })
    .joined(member('task_1'), true)
    .joined(member('task_2'), true);

const filed = (id: string) =>
  surfaced(id).filed({ kind: 'task', taskId: TaskId.of(`fix_${id}`) }, NOW);

describe('maintenance measures', () => {
  it('counts what people filed and dismissed, and how the fixes went', () => {
    const checked = filed('checked');
    const check = HistoryCheck.of({
      command: 'npm run lint',
      at: NOW,
      results: [
        {
          correctionId: checked.members[0].correctionId,
          outcome: 'caught',
          paths: ['a.ts'],
          pathsOmitted: 0,
        },
        {
          correctionId: checked.members[1].correctionId,
          outcome: 'missed',
          paths: ['a.ts'],
          pathsOmitted: 0,
        },
        {
          correctionId: checked.members[2].correctionId,
          outcome: 'not-checkable',
          paths: [],
          pathsOmitted: 0,
        },
      ],
    });

    expect(
      maintenanceMeasures([
        surfaced('waiting'),
        surfaced('dismissed').dismissed(UserId.of('user_1'), NOW),
        checked.checked(check),
        filed('merged').merged(NOW),
        filed('closed').abandoned(NOW),
      ]),
    ).toEqual({
      filed: 3,
      dismissed: 1,
      merged: 1,
      closed: 1,
      caught: 1,
      checked: 2,
    });
  });

  it('keeps counting a merged fix after its pattern reopens and is filed again', () => {
    const later = new Date(NOW.getTime() + 60_000);
    const refiled = filed('again')
      .merged(NOW)
      .joined(
        {
          correctionId: CorrectionId.of('corr_after_fix'),
          taskId: TaskId.of('task_3'),
          stationId: StationId.of('station_build'),
          at: later,
          by: 'person' as const,
          revert: false,
        },
        true,
      )
      .filed({ kind: 'task', taskId: TaskId.of('fix_again_2') }, later);

    expect(refiled.state).toBe('filed');
    expect(maintenanceMeasures([refiled])).toMatchObject({
      filed: 2,
      merged: 1,
      closed: 0,
    });
  });

  it('counts nothing on a line with no patterns', () => {
    expect(maintenanceMeasures([])).toEqual({
      filed: 0,
      dismissed: 0,
      merged: 0,
      closed: 0,
      caught: 0,
      checked: 0,
    });
  });
});
