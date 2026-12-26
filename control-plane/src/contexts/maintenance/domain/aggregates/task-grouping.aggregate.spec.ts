import {
  ESTIMATED,
  reported,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import { InvalidTaskGroupingError } from '@maintenance/domain/exceptions/invalid-task-grouping.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-20T10:00:00.000Z');

const PLACE = {
  taskId: TaskId.of('task_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
};

const decided = () => TaskGrouping.decided(PLACE);

describe('a task grouping', () => {
  it('is due as soon as the task is decided', () => {
    expect(decided().isDue(NOW)).toBe(true);
    expect(decided().round).toBe(1);
  });

  it('groups in a new round when the task is decided again', () => {
    const grouped = decided().leaseJob(NOW).grouped();

    expect(grouped.isDue(NOW)).toBe(false);
    expect(() => grouped.leaseJob(NOW)).toThrow(InvalidTaskGroupingError);

    const again = grouped.decidedAgain();

    expect(again.round).toBe(2);
    expect(again.isDue(NOW)).toBe(true);
    expect(again.decidedAgain()).toBe(again);
  });

  it('is decided in the same round when a decision comes while it waits because its task finished', () => {
    const finished = TaskGrouping.finished(PLACE).leaseJob(NOW);
    const again = finished.decidedAgain();

    expect(finished).toMatchObject({ isDecided: false, pending: true });
    expect(again).toMatchObject({ isDecided: true, pending: true, round: 1 });
    expect(finished.grouped().decidedAgain()).toMatchObject({
      isDecided: true,
      pending: true,
      round: 2,
    });
  });

  it('waits for its session and wakes only for its own round', () => {
    const waiting = decided().leaseJob(NOW).waitJob(NOW);

    expect(waiting.isDue(NOW)).toBe(false);
    expect(waiting.wake(2, NOW)).toBe(waiting);
    expect(waiting.wake(1, NOW).isDue(NOW)).toBe(true);
  });

  it('is given up after it was interrupted four times', () => {
    let grouping = decided();
    const exhausted: boolean[] = [];

    for (let attempt = 0; attempt < 4; attempt += 1) {
      grouping = grouping.leaseJob(
        new Date(NOW.getTime() + attempt * 60 * 60 * 1000),
      );
      exhausted.push(grouping.jobExhausted);
    }

    expect(exhausted).toEqual([false, false, false, true]);
  });

  it('is held until a given time without counting an attempt', () => {
    const later = new Date('2026-12-01T00:00:00.000Z');
    const held = decided().leaseJob(NOW).heldUntil(later);

    expect(held.isDue(NOW)).toBe(false);
    expect(held.isDue(later)).toBe(true);
    expect(held.job.attempts).toBe(0);
  });

  it('charges its session the estimate when it ends without a reported cost', () => {
    const leased = decided().leaseJob(NOW);
    const atTheEstimate = { session: 'task_1:1', charge: ESTIMATED };

    expect(leased.settled).toBeNull();
    expect(leased.grouped().settled).toEqual(atTheEstimate);
    expect(leased.deadLetter().settled).toEqual(atTheEstimate);
  });

  it('charges its session the cost the session reported', () => {
    const charge = reported({ amount: 0.02, currency: 'USD' });

    expect(decided().leaseJob(NOW).grouped(charge).settled?.charge).toBe(
      charge,
    );
  });

  it('goes on in a new round for the corrections its session said nothing of, and charges the session that ended', () => {
    const charge = reported({ amount: 0.02, currency: 'USD' });
    const next = decided().leaseJob(NOW).groupedInPart(1, charge);

    expect(next.settled).toEqual({ session: 'task_1:1', charge });
    expect(next.session).toBe('task_1:2');
    expect(next.pending).toBe(true);
    expect(next.isDue(NOW)).toBe(true);
    expect(next.job.attempts).toBe(0);
  });

  it('has no next round once it ended, or after a round that sorted nothing', () => {
    const charge = reported({ amount: 0.02, currency: 'USD' });

    expect(() => decided().grouped().groupedInPart(1, charge)).toThrow(
      'A task grouping that ended has no next round.',
    );
    expect(() => decided().groupedInPart(0, charge)).toThrow(
      'A task grouping has no next round after one that sorted nothing.',
    );
    expect(() => TaskGrouping.finished(PLACE).groupedInPart(1, charge)).toThrow(
      'A task grouping has no next round before its task is decided.',
    );
  });
});
