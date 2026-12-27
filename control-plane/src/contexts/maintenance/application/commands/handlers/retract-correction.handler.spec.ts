import { RetractCorrectionHandler } from '@maintenance/application/commands/handlers/retract-correction.handler';
import { RetractCorrectionCommand } from '@maintenance/application/commands/retract-correction.command';
import type { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import { TeamCorrections } from '@maintenance/application/services/team-corrections.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { NOT_A_PATTERN } from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const AT = new Date('2026-12-12T02:19:00.000Z');

const correction = (
  over: {
    readonly teamId?: string;
    readonly source?: 'sent-back' | 'message';
  } = {},
) =>
  Correction.noted({
    id: CorrectionId.of('corr_1'),
    workspaceId: WORKSPACE,
    teamId: TeamId.of(over.teamId ?? 'team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_build'),
    taskId: TaskId.of('task_1'),
    runId: RunId.of('run_1'),
    source: over.source ?? 'sent-back',
    key: 'action:1',
    text: 'Wrong file.',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: null,
    author: UserId.of('user_1'),
    at: new Date('2026-12-11T10:00:00.000Z'),
  });

const handling = (stored: Correction) => {
  const retract = vi.fn(async (each: Correction, by: UserId | null) =>
    each.retractedBy(by, AT),
  );
  const restore = vi.fn(async (each: Correction, by: UserId) =>
    each.restoredBy(by, AT),
  );
  const handler = new RetractCorrectionHandler(
    new TeamCorrections(
      new MaintenanceAccess({
        mayAct: async (teamId, by) =>
          teamId.value === 'team_1' && by.value === 'u',
        viewerOf: async (_teamId, by) => ({ workspaceId: WORKSPACE, by }),
      }),
      { find: async () => [stored] },
    ),
    partial<CorrectionRetractions>({ retract, restore }),
    { causeUnknownOf: async () => new Set(['corr_1']) },
  );

  return { handler, retract, restore };
};

describe('RetractCorrectionHandler (R11-P3-23)', () => {
  it('retracts a correction of the team, and undoes it', async () => {
    const { handler, retract } = handling(correction());

    const retracted = await handler.execute(
      new RetractCorrectionCommand('team_1', 'corr_1', 'u', true),
    );

    expect(retracted).toMatchObject({
      id: 'corr_1',
      retracted: true,
      retraction: { by: 'u', at: AT.toISOString() },
      causeUnknown: true,
      mayChange: true,
    });
    expect(retract).toHaveBeenCalledWith(expect.anything(), UserId.of('u'));

    const { handler: undoing, restore } = handling(
      correction().retractedBy(UserId.of('u'), AT),
    );

    expect(
      await undoing.execute(
        new RetractCorrectionCommand('team_1', 'corr_1', 'u', false),
      ),
    ).toMatchObject({ retracted: false });
    expect(restore).toHaveBeenCalledWith(expect.anything(), UserId.of('u'));
  });

  it.each([true, false])(
    'changes nothing for a person who only reads the workspace, and says who can (retracted: %s)',
    async (retracted) => {
      const { handler, retract, restore } = handling(correction());

      await expect(
        handler.execute(
          new RetractCorrectionCommand('team_1', 'corr_1', 'reader', retracted),
        ),
      ).rejects.toMatchObject({
        kind: 'not-allowed',
        message:
          'Only members of the team and workspace admins can retract or restore its corrections.',
      });
      expect(retract).not.toHaveBeenCalled();
      expect(restore).not.toHaveBeenCalled();
    },
  );

  it('finds no correction of another team, or one that never counted', async () => {
    await expect(
      handling(correction({ teamId: 'team_2' })).handler.execute(
        new RetractCorrectionCommand('team_1', 'corr_1', 'u', true),
      ),
    ).rejects.toMatchObject({ kind: 'not-found' });
    await expect(
      handling(
        correction({ source: 'message' }).classifiedAs(NOT_A_PATTERN),
      ).handler.execute(
        new RetractCorrectionCommand('team_1', 'corr_1', 'u', true),
      ),
    ).rejects.toMatchObject({ kind: 'not-found' });
  });
});
