import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { followedAtOf } from '@insights/domain/services/followed-run';
import { StationPass } from '@insights/domain/value-objects/station-pass.vo';
import { endedRecord, endOf, WORKSPACE } from '@insights/runs.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const FIRST = new Date('2026-09-30T10:00:00.000Z');
const SECOND = new Date('2026-09-30T11:00:00.000Z');
const THIRD = new Date('2026-09-30T12:00:00.000Z');

const first = endedRecord('run_1', { endedAt: FIRST });

describe('followedAtOf', () => {
  it('reads when the station’s next completed run on the task ended', () => {
    expect(
      followedAtOf(first, [
        first,
        endedRecord('run_3', { endedAt: THIRD, runNumber: 3 }),
        endedRecord('run_2', { endedAt: SECOND, runNumber: 2 }),
      ]),
    ).toEqual(SECOND);
  });

  describe('when Spotlight said the pull request conflicts', () => {
    const BETWEEN = new Date('2026-09-30T10:30:00.000Z');
    const back = endedRecord('run_2', {
      endedAt: SECOND,
      queuedAt: new Date('2026-09-30T10:31:00.000Z'),
      startedAt: new Date('2026-09-30T10:32:00.000Z'),
      runNumber: 2,
    });

    it('is not followed by the run its work came back for because its base moved after the push', () => {
      expect(followedAtOf(first, [first, back], [BETWEEN])).toBeNull();
    });

    it('is still followed when its work came back for a conflict of the head as pushed', () => {
      expect(followedAtOf(first, [first, back], [])).toEqual(SECOND);
    });

    it('is still followed when a run elsewhere sent the work back after the conflict, and not when it passed it on elsewhere', () => {
      const review = (to: string) =>
        endedRecord('run_review', {
          stationId: 'station_review',
          endedAt: new Date('2026-09-30T10:30:30.000Z'),
        }).passTo(
          StationPass.of(
            StationId.of(to),
            new Date('2026-09-30T10:30:30.000Z'),
          ),
        );

      expect(
        followedAtOf(first, [first, review('station_1'), back], [BETWEEN]),
      ).toEqual(SECOND);
      expect(
        followedAtOf(first, [first, review('station_merge'), back], [BETWEEN]),
      ).toBeNull();
    });

    it('is not followed when the send-back that brought the work back had an outside cause, whenever the conflict was recorded (R11-P3-34)', () => {
      const review = endedRecord('run_review', {
        stationId: 'station_review',
        endedAt: new Date('2026-09-30T10:30:30.000Z'),
      }).passTo(
        StationPass.of(
          StationId.of('station_1'),
          new Date('2026-09-30T10:30:30.000Z'),
        ),
      );

      expect(followedAtOf(first, [first, review, back], [], true)).toBeNull();
      expect(followedAtOf(first, [first, review, back], [], false)).toEqual(
        SECOND,
      );
    });

    it('is still followed when the base moved only before the run ended, or after its work came back', () => {
      expect(
        followedAtOf(
          first,
          [first, back],
          [new Date('2026-09-30T09:59:00.000Z'), THIRD],
        ),
      ).toEqual(SECOND);
    });
  });

  it('is null for the station’s last completed run on the task', () => {
    expect(
      followedAtOf(endedRecord('run_2', { endedAt: SECOND }), [
        first,
        endedRecord('run_2', { endedAt: SECOND }),
      ]),
    ).toBeNull();
  });

  it.each(['failed', 'stopped', 'exhausted', 'cancelled'] as const)(
    'is not followed by a later run that %s',
    (ending) => {
      expect(
        followedAtOf(first, [
          endedRecord('run_2', { endedAt: SECOND, ending }),
        ]),
      ).toBeNull();
    },
  );

  it('is not followed by a later run its task superseded', () => {
    expect(
      followedAtOf(first, [
        endedRecord('run_2', { endedAt: SECOND }).supersededByItsTask(SECOND),
      ]),
    ).toBeNull();
  });

  it('is not followed by a run at another station or on another task', () => {
    expect(
      followedAtOf(first, [
        endedRecord('run_2', { endedAt: SECOND, stationId: 'station_2' }),
        endedRecord('run_3', { endedAt: SECOND, taskId: 'task_2' }),
      ]),
    ).toBeNull();
  });

  it('is not followed by a run on a task of the same id in another workspace', () => {
    expect(
      followedAtOf(first, [
        RunRecord.empty(RunId.of('run_2'), WorkspaceId.of('ws_2')).recordEnd(
          endOf({ endedAt: SECOND }),
        ),
      ]),
    ).toBeNull();
  });

  it('lets the run of the greater id follow a run that ended at the same moment', () => {
    const twin = endedRecord('run_2', { endedAt: FIRST });

    expect(followedAtOf(first, [first, twin])).toEqual(FIRST);
    expect(followedAtOf(twin, [first, twin])).toBeNull();
  });

  it('is null for a run that has not ended', () => {
    expect(
      followedAtOf(RunRecord.empty(RunId.of('run_0'), WORKSPACE), [
        endedRecord('run_2', { endedAt: SECOND }),
      ]),
    ).toBeNull();
  });
});
