import { appliedCommitsInMemory } from '@lines/application/ports/applied-commit-ledger.fake-spec';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { TaskCounts } from '@lines/domain/value-objects/stranded-station';
import { linesProjections } from '@lines/presentation/events/lines.projections';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const NOW = new Date('2026-11-28T09:00:00.000Z');

const appliedTo = (lineId: LineId) => ({
  workspaceId: WORKSPACE,
  teamId: TEAM,
  lineId,
  lineVersion: 2,
  stationIds: [],
  commit: SourceCommit.of({ repository: 'acme/config', sha: 'a'.repeat(40) }),
  appliedAt: NOW,
});

describe('linesProjections', () => {
  it('erases the commits applied to a line when the line is deleted', async () => {
    const ledger = appliedCommitsInMemory();
    let next = 0;
    const line = Line.create({
      by: changeActorIn(),
      workspaceId: WORKSPACE,
      teamId: TEAM,
      line: BUILT_IN_LINES[0],
      harness: HarnessId.of('dev'),
      newId: () => `id_${++next}`,
    });
    const other = LineId.of('line_other');
    await ledger.record(appliedTo(line.id));
    await ledger.record(appliedTo(other));
    line.pullEvents();

    const events = line.delete(TaskCounts.NONE, changeActorIn()).pullEvents();
    const projections = linesProjections(ledger, {
      now: () => NOW,
      sleep: async () => undefined,
    });

    for (const event of events) {
      for (const projection of projections.filter((each) =>
        each.matches(event),
      )) {
        await projection.project(event);
      }
    }

    expect(ledger.recorded.map((each) => each.lineId)).toEqual([other]);
  });
});
