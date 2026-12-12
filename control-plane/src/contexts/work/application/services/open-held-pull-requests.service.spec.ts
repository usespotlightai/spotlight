import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { OpenHeldPullRequests } from '@work/application/services/open-held-pull-requests.service';
import { PullRequestOpeningHold } from '@work/domain/value-objects/pull-request-opening-hold.vo';
import { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-12T01:22:00.000Z');

const holdOf = (task: string) =>
  PullRequestOpeningHold.placed({
    taskId: TaskId.of(task),
    repository: Repository.of('acme/widgets'),
    runId: RunId.of('run_1'),
    stationId: StationId.of('station_1'),
    title: PullRequestTitle.of('Fix the queue'),
    body: '',
    resetsAt: NOW,
    now: NOW,
  });

describe('OpenHeldPullRequests', () => {
  it('opens each held pull request due, and one failing does not stop the rest', async () => {
    const tried: string[] = [];
    const error = vi.fn();
    const job = new OpenHeldPullRequests(
      { due: async () => [holdOf('task_1'), holdOf('task_2')] },
      {
        openHeld: async (hold) => {
          tried.push(hold.taskId.value);
          if (hold.taskId.value === 'task_1') {
            throw new Error('boom');
          }
        },
      },
      { now: () => NOW, sleep: async () => {} },
      { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error },
    );

    await job.processDue();

    expect(tried).toEqual(['task_1', 'task_2']);
    expect(error).toHaveBeenCalledTimes(1);
  });
});
