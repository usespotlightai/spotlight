import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { OrderTaskRun } from '@work/application/events/handlers/order-task-run.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { DispatchTask } from '@work/application/services/dispatch-task.service';
import type { OrderedRun } from '@work/application/services/ordered-run';
import type {
  VariantLines,
  VariedLine,
} from '@work/application/services/variant-lines.service';
import type { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { BriefedMemories } from '@work/domain/value-objects/briefed-memories.vo';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { StationConfig } from '@work/domain/value-objects/station-config.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const RUN = RunId.of('run_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const NOW = new Date('2026-09-17T09:00:00.000Z');

const delivery = (workspaceId = 'ws_1', backlogId = 'station_1') =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of(workspaceId),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationOf({
        id: StationId.of(backlogId),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        color: '#a3a8b0',
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of('station_completed'),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 1,
        color: '#a3a8b0',
        kind: 'completed',
      }),
    ],
  });

const added = () =>
  Task.add({
    line: delivery(WORKSPACE.value),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Drain the queue'),
    rank: TaskRank.of('i'),
    now: new Date('2026-09-17T09:00:00.000Z'),
    newId: () => 'task_1',
  });

const ORDERED: OrderedRun = {
  order: {
    runId: RUN.value,
    workspaceId: WORKSPACE.value,
    harness: 'dev',
    priority: 0,
    placement: {
      labelGroups: [],
      image: null,
      workingCopies: { kind: 'spotlight' },
      storeFollows: null,
    },
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'Drain the queue.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
    requester: {
      owner: 'work',
      kind: 'task',
      id: 'task_1',
      token: '0',
      team: 'team_1',
    },
    policy: {
      holdsTurn: true,
      gated: true,
      actsBeyondItself: true,
      asks: 'requester',
      listed: true,
      exclusive: true,
      waitsOutUsageLimits: false,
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
  },
  briefedTask: null,
  briefedMemories: BriefedMemories.none(),
  configuredAs: null,
  repositories: [],
  toolsOnMarks: [],
};

const ordering = (
  over: {
    task?: Task;
    existing?: Dispatch | null;
    ordered?: OrderedRun | null;
    varied?: VariedLine;
  } = {},
) => {
  const task = over.task ?? Task.rehydrate({ ...added(), currentRunId: RUN });
  const added_ = vi.fn<(dispatch: Dispatch) => Promise<void>>(async () => {});
  const order = vi.fn(async (_input: { readonly line: unknown }) =>
    over.ordered === undefined ? ORDERED : over.ordered,
  );
  const handler = new OrderTaskRun(
    partial<TaskRepository>({ find: async () => task }),
    partial<LineMapsPort>({
      findByStation: async () => delivery(),
    }),
    {
      find: async () => over.existing ?? null,
      add: added_,
      save: async () => undefined,
    } satisfies DispatchRepository,
    partial<DispatchTask>({ ordered: order }),
    { now: () => NOW, sleep: async () => {} },
    partial<VariantLines>({
      forTask: async (_task, line) => over.varied ?? { line, variant: null },
    }),
  );

  return { handler, task, added: added_, order };
};

const handed = (task: Task) => new TaskRunAssigned(task.id, WORKSPACE, RUN);

describe('OrderTaskRun', () => {
  it('records the order of the run a task was dispatched to, briefing and all', async () => {
    const { handler, task, added } = ordering();

    await handler.on(handed(task));

    const dispatch = firstOf(added.mock.calls)?.[0];
    expect(dispatch?.subject).toEqual({
      kind: 'task',
      taskId: task.id,
      revision: task.revision,
      stationId: task.stationId,
      driver: 'line',
    });
    expect(dispatch?.briefing).toBe('Drain the queue.');
    expect(dispatch?.teamId?.value).toBe('team_1');
    expect(dispatch?.pullEvents().map((each) => each.kind)).toEqual([
      'dispatch.ordered',
    ]);
  });

  it('records the tools the task’s marks enabled for the run', async () => {
    const { handler, task, added } = ordering({
      ordered: { ...ORDERED, toolsOnMarks: [Tool.of('sentry.get-issue')] },
    });

    await handler.on(handed(task));

    expect(
      added.mock.calls[0]?.[0]?.toolsOnMarks.map((each) => each.value),
    ).toEqual(['sentry.get-issue']);
  });

  it('records the repositories the run’s order checks out', async () => {
    const API = Repository.of('acme/api');
    const { handler, task, added } = ordering({
      ordered: { ...ORDERED, repositories: [API] },
    });

    await handler.on(handed(task));

    expect(added.mock.calls[0]?.[0]?.repositories).toEqual([API]);
  });

  it('orders the run against the line its station variant gives the task, and records the arm', async () => {
    const VARIED = delivery('ws_1', 'station_1');
    const config = StationConfig.rehydrate(
      {
        prompt: null,
        harness: 'dev',
        model: null,
        effort: null,
        profile: null,
        image: null,
        repositories: [],
        skills: [],
        tools: [],
        decisions: false,
        memories: false,
        memoryFiles: [],
      },
      'c'.repeat(64),
    );
    const { handler, task, added, order } = ordering({
      ordered: { ...ORDERED, configuredAs: config },
      varied: { line: VARIED, variant: { id: 'canary_1', arm: 'variant' } },
    });

    await handler.on(handed(task));

    expect(order.mock.calls[0]?.[0]).toMatchObject({ line: VARIED });
    expect(added.mock.calls[0]?.[0]?.variant).toEqual({
      id: 'canary_1',
      arm: 'variant',
    });
  });

  it('records no variant arm for a run its station could not order', async () => {
    const { handler, task, added } = ordering({
      ordered: null,
      varied: { line: delivery(), variant: { id: 'canary_1', arm: 'live' } },
    });

    await handler.on(handed(task));

    expect(added.mock.calls[0]?.[0]?.variant).toBeNull();
  });

  it('orders nothing twice', async () => {
    const { handler, task, order } = ordering({
      existing: partial<Dispatch>({}),
    });

    await handler.on(handed(task));

    expect(order).not.toHaveBeenCalled();
  });

  it('leaves a task alone that has since been handed elsewhere', async () => {
    const { handler, order } = ordering({ task: added() });

    await handler.on(handed(added()));

    expect(order).not.toHaveBeenCalled();
  });

  it('refuses the run, for the task to drop it, when its station has no order', async () => {
    const { handler, task, added } = ordering({ ordered: null });

    await handler.on(handed(task));

    const dispatch = firstOf(added.mock.calls)?.[0];
    expect(dispatch?.refusedBecause).toBe('no-order');
    expect(dispatch?.pullEvents().map((each) => each.kind)).toEqual([
      'dispatch.refused',
    ]);
  });
});
