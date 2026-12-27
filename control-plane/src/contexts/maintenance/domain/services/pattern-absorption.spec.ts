import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { patternAbsorptionOf } from '@maintenance/domain/services/pattern-absorption';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T22:50:00.000Z');

const watching = (
  id: string,
  line = 'line_1',
  concerns: 'change' | 'pull-request' = 'change',
): Pattern =>
  Pattern.ofCorrection({
    id: PatternId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of(line),
    key: `key-of-${id}`,
    summary: 'The agent writes a bare "not found"',
    type: 'codebase',
    concerns,
    member: {
      correctionId: CorrectionId.of(`${id}_1`),
      taskId: TaskId.of(`task_of_${id}`),
      stationId: StationId.of('station_build'),
      at: NOW,
      by: 'person' as const,
      revert: false,
    },
    surfaces: true,
  });

const ids = (absorption: ReturnType<typeof patternAbsorptionOf>) =>
  absorption && [absorption.kept.id.value, absorption.absorbed.id.value];

describe('absorbing one of two patterns that name the same mistake', () => {
  it('keeps the one the grouping named to keep when both are still watching', () => {
    expect(
      ids(patternAbsorptionOf(watching('cli'), watching('vague'))),
    ).toEqual(['vague', 'cli']);
  });

  it('keeps the one already filed, whichever way the grouping named them', () => {
    const filed = aFiledPattern('vague', NOW);

    expect(ids(patternAbsorptionOf(filed, watching('cli')))).toEqual([
      'vague',
      'cli',
    ]);
    expect(ids(patternAbsorptionOf(watching('cli'), filed))).toEqual([
      'vague',
      'cli',
    ]);
  });

  it('keeps the one the grouping named to keep when both are surfaced', () => {
    const surfaced = (id: string): Pattern =>
      watching(id)
        .joined(
          {
            correctionId: CorrectionId.of(`${id}_2`),
            taskId: TaskId.of(`task_2_of_${id}`),
            stationId: StationId.of('station_build'),
            at: NOW,
            by: 'person' as const,
            revert: false,
          },
          true,
        )
        .joined(
          {
            correctionId: CorrectionId.of(`${id}_3`),
            taskId: TaskId.of(`task_3_of_${id}`),
            stationId: StationId.of('station_build'),
            at: NOW,
            by: 'person' as const,
            revert: false,
          },
          true,
        );
    expect(surfaced('cli').state).toBe('surfaced');

    expect(
      ids(patternAbsorptionOf(surfaced('cli'), surfaced('vague'))),
    ).toEqual(['vague', 'cli']);
  });

  it('absorbs nothing when both already went past waiting for the team', () => {
    expect(
      patternAbsorptionOf(aFiledPattern('a', NOW), aFiledPattern('b', NOW)),
    ).toBeNull();
  });

  it('absorbs nothing across lines, or a pattern into itself', () => {
    expect(
      patternAbsorptionOf(watching('a'), watching('b', 'line_2')),
    ).toBeNull();
    const one = watching('a');
    expect(patternAbsorptionOf(one, one)).toBeNull();
  });

  it('absorbs nothing between a pattern about the change and one about the pull request’s text (R8-22b)', () => {
    expect(
      patternAbsorptionOf(
        watching('a'),
        watching('b', 'line_1', 'pull-request'),
      ),
    ).toBeNull();
  });
});
