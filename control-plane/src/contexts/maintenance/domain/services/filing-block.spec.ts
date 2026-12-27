import {
  Pattern,
  type PatternMember,
  SEARCH_CLAIM_MS,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { filingBlockOf } from '@maintenance/domain/services/filing-block';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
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

const surfaced = (
  id: string,
  type: 'codebase' | 'station' = 'codebase',
): Pattern =>
  Pattern.ofCorrection({
    id: PatternId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    key: `key_${id}`,
    summary: 'Agents forget the null check on optional settings',
    type,
    member: member('task_1'),
    surfaces: true,
  })
    .joined(member('task_1'), true)
    .joined(member('task_2'), true);

const filedToTask = (id: string): Pattern =>
  surfaced(id).filed({ kind: 'task', taskId: TaskId.of(`task_${id}`) }, NOW);

const LINE = { hasStation: true, maxOpen: 1 };

describe('filingBlockOf', () => {
  it('lets a surfaced code pattern be filed while a maintenance slot is free', () => {
    const pattern = surfaced('pattern_1');

    expect(filingBlockOf(pattern, LINE, [pattern], NOW, true)).toBeNull();
  });

  it('says every slot is taken once the open maintenance tasks fill the line', () => {
    const pattern = surfaced('pattern_1');
    const onLine = [pattern, filedToTask('pattern_2')];

    expect(filingBlockOf(pattern, LINE, onLine, NOW, true)).toBe('slots-full');
    expect(
      filingBlockOf(
        pattern,
        { hasStation: true, maxOpen: 2 },
        onLine,
        NOW,
        true,
      ),
    ).toBeNull();
  });

  it('says the line has no work station to file a code pattern at', () => {
    const pattern = surfaced('pattern_1');

    expect(
      filingBlockOf(
        pattern,
        { hasStation: false, maxOpen: 1 },
        [pattern],
        NOW,
        true,
      ),
    ).toBe('no-station');
  });

  it('lets a station pattern go to a search though every slot is taken, since a search holds no slot', () => {
    const pattern = surfaced('pattern_1', 'station');
    const onLine = [pattern, filedToTask('pattern_2')];

    expect(
      filingBlockOf(
        pattern,
        { hasStation: false, maxOpen: 1 },
        onLine,
        NOW,
        true,
      ),
    ).toBeNull();
  });

  it('lets a pattern from the code go to the search of the pattern it is linked to, though every slot is taken', () => {
    const lead = surfaced('pattern_1', 'station');
    const linked = surfaced('pattern_2').linkedTo(
      lead,
      'Seen on the same 2 tasks',
      NOW,
    );
    const onLine = [lead, linked, filedToTask('pattern_3')];

    expect(filingBlockOf(linked, LINE, onLine, NOW, true)).toBeNull();
    expect(
      filingBlockOf(
        linked,
        { hasStation: false, maxOpen: 1 },
        onLine,
        NOW,
        true,
      ),
    ).toBeNull();
  });

  it('says a pattern that no longer waits for the team cannot be filed', () => {
    const filed = filedToTask('pattern_1');

    expect(filingBlockOf(filed, LINE, [filed], NOW, true)).toBe('not-waiting');
  });

  it('says a station search is being asked for until the claim runs out', () => {
    const claimed = surfaced('pattern_1', 'station').claimedForSearch(NOW);

    expect(filingBlockOf(claimed, LINE, [claimed], NOW, true)).toBe(
      'search-asked',
    );
    expect(
      filingBlockOf(
        claimed,
        LINE,
        [claimed],
        new Date(NOW.getTime() + SEARCH_CLAIM_MS),
        true,
      ),
    ).toBeNull();
  });

  it('says a person who may not spend the team’s money cannot file, whatever else keeps the pattern from it', () => {
    const waiting = surfaced('pattern_1');
    const filed = filedToTask('pattern_2');

    expect(filingBlockOf(waiting, LINE, [waiting], NOW, false)).toBe(
      'may-not-file',
    );
    expect(filingBlockOf(filed, LINE, [filed], NOW, false)).toBe(
      'may-not-file',
    );
  });
});
