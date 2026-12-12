import { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { OutsideCause } from '@maintenance/domain/services/outside-cause';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const TASK = TaskId.of('task_1');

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

const retracting = (stored: readonly Correction[]) => {
  const saved: Correction[] = [];
  const queued = new Map<string, OutsideCause | null>();
  const groupings: TaskGrouping[] = [];
  const grouping = TaskGrouping.decided({
    taskId: TASK,
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
  }).grouped();

  const retractions = new CorrectionRetractions(
    partial<CorrectionRepository>({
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
      ofTask: async () => grouping,
      save: async (each) => {
        groupings.push(each);
      },
    },
    { inTransaction: (work) => work() },
  );

  return { retractions, saved, queued, groupings };
};

describe('CorrectionRetractions (R11-P3-23)', () => {
  it('retracts the correction a dismissed review recorded, and queues its patterns to let it go', async () => {
    const dismissed = reviewed('corr_1', 'review:6306287818');
    const other = reviewed('corr_2', 'review:6306448650');
    const { retractions, saved, queued } = retracting([dismissed, other]);

    await retractions.reviewDismissed(WORKSPACE, 6306287818);
    await retractions.reviewDismissed(WorkspaceId.of('ws_2'), 6306448650);

    expect(saved.map((each) => [each.id.value, each.retracted])).toEqual([
      ['corr_1', true],
    ]);
    expect([...queued]).toEqual([['corr_1', 'retracted']]);
  });

  it('does nothing for a correction already retracted', async () => {
    const already = reviewed('corr_1', 'review:1').causedOutside('retracted');
    const { retractions, saved } = retracting([already]);

    expect(await retractions.retract(already)).toBe(already);
    expect(saved).toEqual([]);
  });

  it('does nothing to undo for a correction never retracted', async () => {
    const counted = reviewed('corr_1', 'review:1');
    const { retractions, saved, groupings } = retracting([counted]);

    expect(await retractions.restore(counted)).toBe(counted);
    expect(saved).toEqual([]);
    expect(groupings).toEqual([]);
  });

  it('undoes a retraction: the correction counts again and its task is grouped again', async () => {
    const correction = reviewed('corr_1', 'review:1');
    const { retractions, saved, queued, groupings } = retracting([correction]);

    const retracted = await retractions.retract(correction);
    const restored = await retractions.restore(retracted);

    expect(restored.faultsItsRun).toBe(true);
    expect(saved.map((each) => each.retracted)).toEqual([true, false]);
    expect(queued.size).toBe(0);
    expect(groupings).toHaveLength(1);
  });

  it('reads an agent review’s outside cause again once undone, as when it was recorded', async () => {
    const review = Correction.noted({
      ...reviewedInput('corr_9', 'agent-review:run_1'),
      source: 'agent-review',
    });
    const { retractions, queued } = retracting([review]);

    await retractions.restore(await retractions.retract(review));

    expect([...queued]).toEqual([['corr_9', null]]);
  });
});
