import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import type {
  RunCancellation,
  RunsPort,
} from '@runs/application/ports/runs.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { EnqueueOrderedRun } from '@work/application/events/handlers/enqueue-ordered-run.handler';
import { RunOrdersMapper } from '@work/application/mappers/run-orders.mapper';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { DispatchOrdered } from '@work/domain/events/dispatch-ordered.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { DispatchEnding } from '@work/domain/value-objects/dispatch-ending.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-07T10:00:00.000Z');
const RUN = RunId.of('run_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const ORDER: RunOrderContract = {
  runId: RUN.value,
  workspaceId: WORKSPACE.value,
  harness: 'claude-code',
  priority: 0,
  placement: {
    labelGroups: [],
    image: null,
    workingCopies: { kind: 'spotlight' },
    storeFollows: null,
  },
  spec: {
    command: { executable: 'claude-agent-acp', args: [] },
    briefing: 'Fix the queue.',
    handover: { options: ['Review'], noteLimit: 4_000 },
    resume: {},
  },
  requester: {
    owner: 'work',
    kind: 'task',
    id: 'task_1',
    token: '2',
    team: 'team_1',
  },
  policy: {
    holdsTurn: true,
    gated: true,
    actsBeyondItself: true,
    asks: 'requester',
    listed: true,
    exclusive: true,
    waitsOutHolds: false,
  },
  workingCopy: {
    key: 'work/task-task_1',
    rejoinable: true,
    restores: 'always',
  },
  restore: null,
  extensions: {},
  tags: { taskId: 'task_1' },
  line: null,
  refusal: null,
};

const ordered = () =>
  Dispatch.ordered({
    id: RUN,
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    subject: {
      kind: 'task',
      taskId: TaskId.of('task_1'),
      revision: TaskRevision.of(0),
      stationId: StationId.of('station_1'),
      driver: 'line' as const,
    },
    configuredAs: null,
    order: RunOrdersMapper.toDispatchOrder(ORDER),
    now: NOW,
  });

let stored: Dispatch | null;
let holds: boolean[];
let deleted: boolean;
let calls: string[];
let refuseOrder: boolean;
let cancelled: RunCancellation;

const dispatches: DispatchRepository = {
  find: async () => stored,
  add: async () => undefined,
  save: async (saved) => {
    calls.push(
      `save:${saved.enqueued ? 'enqueued' : (saved.refusedBecause ?? 'ordered')}${saved.detachedAt ? ':detached' : ''}`,
    );
    saved.pullEvents();
    stored = saved;
  },
};

const tasks = partial<TaskRepository>({
  find: async () => {
    const held = holds.shift() ?? false;

    return deleted ? null : partial<Task>({ hasCurrentRun: () => held });
  },
});

const runs = partial<RunsPort>({
  enqueue: vi.fn(async () => {
    calls.push('enqueue');

    return refuseOrder
      ? { outcome: 'refused' as const, reason: 'it names no harness' }
      : { outcome: 'enqueued' as const };
  }),
  cancel: vi.fn(async () => {
    calls.push('cancel');

    return cancelled;
  }),
});

const handler = () =>
  new EnqueueOrderedRun(dispatches, tasks, partial<ChatRepository>({}), runs, {
    starting: async () => true,
  });

const event = new DispatchOrdered(RUN, WORKSPACE);

describe('EnqueueOrderedRun', () => {
  beforeEach(() => {
    stored = ordered();
    holds = [true, true];
    deleted = false;
    calls = [];
    refuseOrder = false;
    cancelled = { was: 'unknown', started: false };
  });

  it('enqueues the order its task still holds and marks it enqueued', async () => {
    await handler().on(event);

    expect(runs.enqueue).toHaveBeenCalledWith(ORDER);
    expect(calls).toEqual(['enqueue', 'save:enqueued']);
  });

  it('does nothing again once enqueued or refused', async () => {
    await handler().on(event);
    calls = [];
    holds = [true, true];

    await handler().on(event);

    expect(calls).toEqual([]);
  });

  it('withdraws an order its task let go of before the run exists, cancelling any run an earlier try made', async () => {
    holds = [false];

    await handler().on(event);

    expect(calls).toEqual(['cancel', 'save:withdrawn']);
  });

  it.each([
    { was: 'queued', started: false },
    { was: 'claimed', started: true },
    { was: 'ended', started: true },
  ] as const)(
    'keeps the run of an earlier try on the trail once its task went on without it: $was',
    async (found) => {
      holds = [false];
      cancelled = found;

      await handler().on(event);

      expect(calls).toEqual(['cancel', 'save:enqueued']);
    },
  );

  it.each(['withdrawn', 'order-refused'] as const)(
    'cancels the run it made after another server refused the order, and no other run: %s',
    async (because) => {
      vi.mocked(runs.enqueue).mockImplementationOnce(async () => {
        calls.push('enqueue');
        stored = ordered().refusedFor(because);

        return { outcome: 'enqueued' };
      });

      await handler().on(event);

      expect(calls).toEqual(['enqueue', 'cancel']);
      expect(runs.cancel).toHaveBeenLastCalledWith(RUN, expect.any(String));
      expect(stored?.refusedBecause).toBe(because);
    },
  );

  it('withdraws the order of a deleted task', async () => {
    deleted = true;

    await handler().on(event);

    expect(calls).toEqual(['cancel', 'save:withdrawn']);
  });

  it('cancels the run when the task went on without it while it was enqueued, and leaves it to the task’s own event to say it let go', async () => {
    holds = [true, false];

    await handler().on(event);

    expect(calls).toEqual(['enqueue', 'cancel', 'save:enqueued']);
  });

  it('refuses an order the runs refuse, so the task drops the run', async () => {
    refuseOrder = true;

    await handler().on(event);

    expect(calls).toEqual(['enqueue', 'save:order-refused']);
  });

  it('only marks enqueued a run that already ended, as a refused order does at once', async () => {
    stored = ordered().ended(
      DispatchEnding.of({
        endedAt: NOW,
        outcome: 'failed',
        failure: 'refused',
        stopped: false,
      }),
      false,
    );

    await handler().on(event);

    expect(calls).toEqual(['save:enqueued']);
  });

  it('retries with the same order after a failure to enqueue', async () => {
    vi.mocked(runs.enqueue).mockRejectedValueOnce(new Error('database away'));

    await expect(handler().on(event)).rejects.toThrow('database away');
    await handler().on(event);

    expect(vi.mocked(runs.enqueue).mock.lastCall).toEqual([ORDER]);
    expect(stored?.enqueued).toBe(true);
  });
});
