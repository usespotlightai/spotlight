import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { PullRequestOpeningHold } from '@work/domain/value-objects/pull-request-opening-hold.vo';
import { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-12T00:29:00.000Z');
const RESET = new Date('2026-12-12T01:22:00.000Z');

const placed = (resetsAt: Date) =>
  PullRequestOpeningHold.placed({
    taskId: TaskId.of('task_1'),
    repository: Repository.of('acme/widgets'),
    runId: RunId.of('run_1'),
    stationId: StationId.of('station_1'),
    title: PullRequestTitle.of('Fix the queue'),
    body: '',
    resetsAt,
    now: NOW,
  });

describe('a pull request held for GitHub’s API limit', () => {
  it('is due when the limit resets', () => {
    const hold = placed(RESET);

    expect(hold.until).toEqual(RESET);
    expect(hold.dueAt(new Date(RESET.getTime() - 1))).toBe(false);
    expect(hold.dueAt(RESET)).toBe(true);
  });

  it('waits a minute for a reset already past, or one too far off to believe', () => {
    const minute = new Date(NOW.getTime() + 60_000);

    expect(placed(new Date(NOW.getTime() - 1)).until).toEqual(minute);
    expect(placed(new Date('2026-12-20T00:00:00.000Z')).until).toEqual(minute);
  });

  it('is held again to the next reset, until GitHub refused it six times', () => {
    let hold: PullRequestOpeningHold | null = placed(NOW);

    for (let tries = 1; tries < 6; tries += 1) {
      hold = hold?.heldAgain(RESET, NOW) ?? null;
      expect(hold).toMatchObject({ until: RESET, tries });
    }

    expect(hold?.heldAgain(RESET, NOW)).toBeNull();
  });
});
