import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { reported } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import {
  afterNothingToSort,
  afterOneMoreOpen,
  afterSorting,
  beforeItsSession,
  sortedAtItsEnd,
  sortedByAnswer,
} from '@maintenance/domain/services/sorting-rounds';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const PLACE = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  taskId: TaskId.of('task_1'),
};
const CHARGE = reported({ amount: 0.02, currency: 'USD' });

const said = (id: string): Correction =>
  Correction.noted({
    ...PLACE,
    id: CorrectionId.of(id),
    stationId: StationId.of('station_1'),
    runId: RunId.of('run_1'),
    source: 'message',
    key: `note:${id}`,
    text: id,
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: 1,
    author: null,
    at: new Date('2026-12-10T12:00:00.000Z'),
  });

const OPEN = [said('one'), said('two')];

describe('the rounds in which the corrections of a task are sorted', () => {
  it('sort what the answer names, and all when it names none', () => {
    expect(sortedByAnswer(OPEN, new Set(['two', 'gone']))).toEqual([OPEN[1]]);
    expect(sortedByAnswer(OPEN, new Set(['gone']))).toEqual(OPEN);
    expect(sortedByAnswer(OPEN, new Set())).toEqual(OPEN);
  });

  it('look again at once when a correction came while nothing was to sort, and end otherwise', () => {
    const now = new Date('2026-12-10T12:00:00.000Z');
    const again = afterNothingToSort(
      TaskGrouping.decided(PLACE),
      { left: 1, paid: false },
      now,
    );

    expect(again).toMatchObject({ pending: true, round: 1 });
    expect(again?.isDue(now)).toBe(true);
    expect(
      afterNothingToSort(
        TaskGrouping.decided(PLACE),
        { left: 0, paid: false },
        now,
      )?.pending,
    ).toBe(false);
  });

  it('go on while a correction is open, and end when none is', () => {
    const grouping = TaskGrouping.decided(PLACE);

    expect(
      afterSorting(grouping, { sorted: 1, left: 1 }, CHARGE),
    ).toMatchObject({ pending: true, round: 2 });
    expect(
      afterSorting(grouping, { sorted: 1, left: 0 }, CHARGE),
    ).toMatchObject({ pending: false, round: 1 });
  });

  it('begin when a task finishes without a pull request, for what was corrected before that', () => {
    const at = (time: string) => ({
      finishedAt: new Date(time),
      pullRequests: [],
    });
    const later = at('2026-12-10T12:00:00.000Z');

    expect(sortedAtItsEnd(later, OPEN)).toBe(true);
    expect(sortedAtItsEnd(later, [])).toBe(false);
    expect(sortedAtItsEnd(at('2026-12-10T11:59:59.999Z'), OPEN)).toBe(false);
    expect(sortedAtItsEnd({ ...later, finishedAt: null }, OPEN)).toBe(false);
    expect(sortedAtItsEnd({ ...later, pullRequests: ['#7'] }, OPEN)).toBe(
      false,
    );
  });

  it('are one at most for a task that only finished, until it is decided', () => {
    const now = new Date('2026-12-10T12:00:00.000Z');
    const finished = TaskGrouping.finished(PLACE);
    const sorted = afterSorting(finished, { sorted: 1, left: 1 }, CHARGE);

    expect(sorted).toMatchObject({ pending: false, round: 1 });
    expect(afterOneMoreOpen(sorted)).toBe(sorted);
    expect(afterOneMoreOpen(sorted.decidedAgain().grouped())).toMatchObject({
      pending: true,
      round: 3,
    });
    expect(
      afterNothingToSort(finished, { left: 0, paid: false }, now),
    ).toBeNull();
    expect(
      afterNothingToSort(finished, { left: 0, paid: true }, now)?.pending,
    ).toBe(false);
  });

  it('of a task that only finished go on to a session while it is still finished without a pull request', () => {
    const finished = TaskGrouping.finished(PLACE);
    const decided = TaskGrouping.decided(PLACE);
    const ended = { finishedAt: new Date(), pullRequests: [] };
    const reopened = { finishedAt: null, pullRequests: [] };

    expect(beforeItsSession(finished, ended, false)).toBe(finished);
    expect(beforeItsSession(finished, reopened, false)).toBeNull();
    expect(
      beforeItsSession(finished, { ...ended, pullRequests: ['#7'] }, false),
    ).toBeNull();
    expect(beforeItsSession(finished, reopened, true)).toBe(finished);
    expect(beforeItsSession(decided, reopened, false)).toBe(decided);
  });

  it('end without a session after the first one, when a server from before this rule began another', () => {
    const now = new Date('2026-12-10T12:00:00.000Z');
    const ended = { finishedAt: new Date(), pullRequests: [] };
    const second = TaskGrouping.rehydrate({
      ...PLACE,
      round: 2,
      decided: false,
      pending: true,
      job: PendingJob.fresh(),
      version: 3,
    });

    expect(beforeItsSession(second, ended, false)).toMatchObject({
      pending: false,
      round: 2,
    });
    expect(beforeItsSession(second, ended, true)).toBe(second);
    expect(
      afterNothingToSort(second, { left: 0, paid: false }, now),
    ).toMatchObject({ pending: false, round: 2 });
  });
});
