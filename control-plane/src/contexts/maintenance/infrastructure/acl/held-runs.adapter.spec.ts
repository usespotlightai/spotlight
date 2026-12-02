import { HeldRuns } from '@maintenance/infrastructure/acl/held-runs.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type {
  LeasedRunLookup,
  RunLookup,
  WorkRunLookupPort,
} from '@work/application/ports/work-run-lookup.port';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('run_1');
const RUNNER = RunnerId.of('runner_1');

const heldAs = (leased: Partial<LeasedRunLookup> | null) =>
  new HeldRuns(
    partial<WorkRunLookupPort>({
      leasedBy: async () =>
        leased &&
        partial<LeasedRunLookup>({
          id: RUN,
          teamId: TeamId.of('team_1'),
          taskId: null,
          replayedTaskId: null,
          trial: false,
          asOf: null,
          ...leased,
        }),
      run: async () =>
        partial<RunLookup>({ setups: new Map([['web', 'npm ci']]) }),
    }),
  ).heldBy(RUN, RUNNER);

describe('HeldRuns', () => {
  it('holds a task’s run for its task', async () => {
    const held = await heldAs({ taskId: TaskId.of('task_1') });

    expect(held?.taskId?.value).toBe('task_1');
    expect(held?.replayedAsOf).toBeNull();
    expect(held?.setups.get('web')).toBe('npm ci');
  });

  it('holds a replay for the task it replays, as of when its original started', async () => {
    const asOf = new Date('2026-11-29T23:21:28.858Z');
    const held = await heldAs({
      replayedTaskId: TaskId.of('task_1'),
      trial: true,
      asOf,
    });

    expect(held?.taskId?.value).toBe('task_1');
    expect(held?.replayedAsOf).toEqual(asOf);
  });

  it('holds no run the runner does not lease', async () => {
    expect(await heldAs(null)).toBeNull();
  });
});
