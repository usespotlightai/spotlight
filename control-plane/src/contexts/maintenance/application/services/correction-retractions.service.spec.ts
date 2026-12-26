import { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { OutsideCause } from '@maintenance/domain/services/outside-cause';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const TASK = TaskId.of('task_1');
const LEAD = UserId.of('user_lead');
const NOW = new Date('2026-12-12T02:19:00.000Z');
const PULL_REQUEST = 'https://github.com/acme/app/pull/720';

const reviewedInput = (
  id: string,
  key: string,
): Parameters<typeof Correction.noted>[0] => ({
  id: CorrectionId.of(id),
  workspaceId: WORKSPACE,
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_build'),
  taskId: TASK,
  runId: RunId.of('run_1'),
  source: 'review-comment',
  key,
  text: 'Add a test that fails without this change.',
  place: null,
  pair: null,
  reviewedHead: null,
  notePosition: null,
  author: null,
  at: new Date('2026-12-11T20:46:44.000Z'),
});

const reviewed = (id: string, key: string) =>
  Correction.noted(reviewedInput(id, key));

const retracting = (
  stored: readonly Correction[],
  dismissedOnGitHub: readonly number[] = [],
  noteStations: ReadonlyMap<number, StationId> = new Map(),
) => {
  const saved: Correction[] = [];
  const queued = new Map<string, OutsideCause | null>();
  const groupings: TaskGrouping[] = [];
  const judgedAgain: string[] = [];
  const reread: StationId[] = [];
  const grouping = TaskGrouping.decided({
    taskId: TASK,
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
  }).grouped();

  const retractions = new CorrectionRetractions(
    partial<CorrectionRepository>({
      find: async (ids) =>
        stored.filter((each) => ids.some((id) => id.equals(each.id))),
      withKeyIn: async (workspaceId, key) =>
        stored.filter(
          (each) => each.workspaceId.equals(workspaceId) && each.key === key,
        ),
      save: async (each) => {
        saved.push(each);
      },
      causeKnown: async (id, cause) => {
        queued.set(id.value, cause);
      },
      causeRead: async (ids) => {
        ids.forEach((each) => queued.delete(each.value));
      },
      readCauseLater: async (id) => {
        queued.set(id.value, queued.get(id.value) ?? null);
      },
    }),
    {
      ofTaskLocked: async () => grouping,
      add: async (each) => {
        groupings.push(each);
      },
      save: async (each) => {
        groupings.push(each);
      },
    },
    {
      dismissed: async (workspaceId, pullRequest, reviewId) =>
        workspaceId.equals(WORKSPACE) &&
        pullRequest === PULL_REQUEST &&
        dismissedOnGitHub.includes(reviewId),
    },
    {
      sendBackCauseChanged: async (runIds) => {
        judgedAgain.push(...runIds.map((each) => each.value));
      },
    },
    {
      sidesChanged: async (stationId) => {
        reread.push(stationId);
      },
    },
    {
      noteStation: async (_task, position) =>
        noteStations.get(position) ?? null,
      task: async () => null,
    },
    { inTransaction: (work) => work() },
    partial<ClockPort>({ now: () => NOW }),
    partial<LoggerPort>({ info: () => undefined }),
  );

  return {
    retractions,
    saved,
    queued,
    groupings,
    judgedAgain,
    reread,
  };
};

describe('CorrectionRetractions (R11-P3-23)', () => {
  it('has Insights judge the run again, and the station’s calibrations read their sides again, once a cause changes (R11-P3-34)', async () => {
    const { retractions, judgedAgain, reread } = retracting([]);

    await retractions.runJudgedAgain(RunId.of('run_1'));
    await retractions.calibrationsReread(
      StationId.of('station_1'),
      CorrectionId.of('corr_1'),
    );

    expect(judgedAgain).toEqual(['run_1']);
    expect(reread).toEqual([StationId.of('station_1')]);
  });

  // A noted send-back from Code Review is recorded on Implementation's run, and also faults the Code Review run it sent back, so both stations read their sides again (R11-P3-49 follow-up).
  it('has the station a person sent work back from read its sides again too, once their send-back changes', async () => {
    const sentBack = Correction.noted({
      ...reviewedInput('corr_1', 'note:4'),
      source: 'sent-back',
      text: 'The GET filter is still capped.',
      notePosition: 4,
      author: UserId.of('user_lead'),
    });
    const { retractions, reread } = retracting(
      [sentBack, reviewed('corr_2', 'review:1')],
      [],
      new Map([[4, StationId.of('station_review')]]),
    );

    await retractions.calibrationsReread(
      StationId.of('station_build'),
      CorrectionId.of('corr_1'),
    );
    await retractions.calibrationsReread(
      StationId.of('station_build'),
      CorrectionId.of('corr_2'),
    );

    expect(reread).toEqual([
      StationId.of('station_build'),
      StationId.of('station_review'),
      StationId.of('station_build'),
    ]);
  });

  it('retracts the correction a dismissed review recorded, and queues its patterns to let it go', async () => {
    const dismissed = reviewed('corr_1', 'review:6306287818');
    const other = reviewed('corr_2', 'review:6306448650');
    const { retractions, saved, queued } = retracting([dismissed, other]);

    await retractions.reviewDismissed(WORKSPACE, 6306287818);
    await retractions.reviewDismissed(WorkspaceId.of('ws_2'), 6306448650);

    expect(saved.map((each) => [each.id.value, each.retracted])).toEqual([
      ['corr_1', true],
    ]);
    expect(saved[0]?.retraction).toEqual({ by: null, at: NOW });
    expect([...queued]).toEqual([['corr_1', 'retracted']]);
  });

  it('retracts a review’s correction recorded after its dismissal, as when recording it was retried', async () => {
    const late = reviewed('corr_1', 'review:6306287818');
    const { retractions, saved } = retracting([late], [6306287818]);

    await retractions.reviewRecorded(WORKSPACE, PULL_REQUEST, 6306287818);

    expect(saved.map((each) => each.retracted)).toEqual([true]);
  });

  it('leaves a review’s correction counting when the review was not dismissed', async () => {
    const counted = reviewed('corr_1', 'review:6306287818');
    const { retractions, saved } = retracting([counted]);

    await retractions.reviewRecorded(WORKSPACE, PULL_REQUEST, 6306287818);

    expect(saved).toEqual([]);
  });

  it('keeps a team member’s undo over a dismissal delivered again', async () => {
    const restored = reviewed('corr_1', 'review:6306287818')
      .retractedBy(null, NOW)
      .restoredBy(LEAD, NOW);
    const { retractions, saved } = retracting([restored]);

    await retractions.reviewDismissed(WORKSPACE, 6306287818);

    expect(saved).toEqual([]);
  });

  it('does nothing for a correction already retracted', async () => {
    const already = reviewed('corr_1', 'review:1').retractedBy(LEAD, NOW);
    const { retractions, saved } = retracting([already]);

    expect(await retractions.retract(already, LEAD)).toBe(already);
    expect(saved).toEqual([]);
  });

  it('does nothing to undo for a correction never retracted', async () => {
    const counted = reviewed('corr_1', 'review:1');
    const { retractions, saved, groupings } = retracting([counted]);

    expect(await retractions.restore(counted, LEAD)).toBe(counted);
    expect(saved).toEqual([]);
    expect(groupings).toEqual([]);
  });

  it('undoes a retraction: its task is grouped again, so the correction counts once grouping finds a mistake in it again', async () => {
    const correction = reviewed('corr_1', 'review:1');
    const { retractions, saved, queued, groupings } = retracting([correction]);

    const retracted = await retractions.retract(correction, LEAD);
    const restored = await retractions.restore(retracted, LEAD);

    expect(restored.awaitsClassification).toBe(true);
    expect(restored).toMatchObject({
      retraction: { by: LEAD, at: NOW },
      restoration: { by: LEAD, at: NOW },
    });
    expect(saved.map((each) => each.retracted)).toEqual([true, false]);
    // A person's review counts again only for what commit order leaves its run (R11-P3-30).
    expect([...queued]).toEqual([['corr_1', null]]);
    expect(groupings).toHaveLength(1);
  });

  it('reads an agent review’s outside cause again once undone, as when it was recorded', async () => {
    const review = Correction.noted({
      ...reviewedInput('corr_9', 'agent-review:run_1'),
      source: 'agent-review',
    });
    const { retractions, queued } = retracting([review]);

    await retractions.restore(await retractions.retract(review, LEAD), LEAD);

    expect([...queued]).toEqual([['corr_9', null]]);
  });
});
