import { RetractCorrectionHandler } from '@maintenance/application/commands/handlers/retract-correction.handler';
import { RetractCorrectionCommand } from '@maintenance/application/commands/retract-correction.command';
import { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import { TeamCorrections } from '@maintenance/application/services/team-corrections.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { NOT_A_PATTERN } from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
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

// What is stored, as the database keeps it: one saved in between refuses who read it before. Each of the writers in between saves right before the person does, once.
const racing = (
  stored: Correction,
  between: readonly ((latest: Correction) => Correction)[],
) => {
  const writers = [...between];
  const saved: Correction[] = [];
  const causes: string[] = [];
  let latest = stored;
  let read: Correction | null = null;
  const corrections = partial<CorrectionRepository>({
    find: async () => {
      read = latest;

      return [latest];
    },
    save: async (each) => {
      latest = writers.shift()?.(latest) ?? latest;

      if (read !== latest) {
        throw new CorrectionVersionConflictError();
      }

      latest = each;
      saved.push(each);
    },
    causeKnown: async (id, cause) => {
      causes.push(`${id.value} ${cause}`);
    },
    causeRead: async (ids) => {
      causes.push(...ids.map((each) => `${each.value} is read`));
    },
    readCauseLater: async () => {},
    causeUnknownOf: async () => new Set(),
  });
  const handler = new RetractCorrectionHandler(
    new TeamCorrections(
      new MaintenanceAccess({
        mayAct: async () => true,
        viewerOf: async (_teamId, by) => ({ workspaceId: WORKSPACE, by }),
      }),
      corrections,
    ),
    new CorrectionRetractions(
      corrections,
      partial<TaskGroupingRepository>({ ofTaskLocked: async () => null }),
      { dismissed: async () => false },
      { sendBackCauseChanged: async () => {} },
      { sidesChanged: async () => {} },
      { noteStation: async () => null, task: async () => null },
      { inTransaction: (work) => work() },
      { now: () => AT, sleep: async () => {} },
      partial<LoggerPort>({ info: () => {} }),
    ),
    corrections,
  );

  return { handler, saved, causes };
};

const sorted = (latest: Correction) => latest.classifiedAs(NOT_A_PATTERN);

const RETRACT = new RetractCorrectionCommand('team_1', 'corr_1', 'u', true);

const RESTORE = new RetractCorrectionCommand('team_1', 'corr_1', 'u', false);

describe('retracting a correction while Spotlight writes it too', () => {
  it('retracts it as it is by then, once, when grouping sorted it in between', async () => {
    const { handler, saved, causes } = racing(correction(), [sorted]);

    expect(await handler.execute(RETRACT)).toMatchObject({
      retracted: true,
      retraction: { by: 'u', at: AT.toISOString() },
    });
    expect(saved.map((each) => each.retracted)).toEqual([true]);
    expect(causes).toEqual(['corr_1 retracted']);
  });

  it('leaves it to the person who retracted it in between, and says who did', async () => {
    const { handler, saved, causes } = racing(correction(), [
      (latest) => latest.retractedBy(UserId.of('colleague'), AT),
    ]);

    expect(await handler.execute(RETRACT)).toMatchObject({
      retracted: true,
      retraction: { by: 'colleague' },
    });
    expect([saved, causes]).toEqual([[], []]);
  });

  it('retracts nothing that no longer counts, as when its cause was found in between', async () => {
    const { handler, saved, causes } = racing(correction(), [
      (latest) => latest.causedOutside('base-moved'),
    ]);

    await expect(handler.execute(RETRACT)).rejects.toMatchObject({
      kind: 'not-found',
    });
    expect([saved, causes]).toEqual([[], []]);
  });

  it('undoes the retraction once on what is there by then', async () => {
    const { handler, saved, causes } = racing(
      correction().retractedBy(UserId.of('colleague'), AT),
      [
        (latest) =>
          latest
            .restoredBy(UserId.of('colleague'), AT)
            .retractedBy(UserId.of('colleague'), AT),
      ],
    );

    expect(await handler.execute(RESTORE)).toMatchObject({ retracted: false });
    expect(saved.map((each) => each.retracted)).toEqual([false]);
    expect(causes).toEqual(['corr_1 is read']);
  });

  it('asks the person to reload once others wrote it before each of three tries', async () => {
    const written = (latest: Correction) =>
      latest
        .retractedBy(UserId.of('colleague'), AT)
        .restoredBy(UserId.of('colleague'), AT);
    const { handler, saved, causes } = racing(correction(), [
      written,
      written,
      written,
    ]);

    await expect(handler.execute(RETRACT)).rejects.toMatchObject({
      kind: 'conflict',
      message: new CorrectionVersionConflictError().message,
    });
    expect([saved, causes]).toEqual([[], []]);
  });
});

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
