import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import { RunOrdersMapper } from '@work/application/mappers/run-orders.mapper';
import { DispatchOrder } from '@work/domain/value-objects/dispatch-order.vo';
import { describe, expect, it } from 'vitest';

const ORDER: RunOrderContract = {
  runId: 'run_1',
  workspaceId: 'ws_1',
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
};

describe('RunOrdersMapper', () => {
  it('reads back the store an order sends its run to', () => {
    const order = {
      ...ORDER,
      placement: {
        ...ORDER.placement,
        workingCopies: { kind: 'store' as const, store: 'pando-eu' },
      },
    };

    expect(
      RunOrdersMapper.toRunOrder(RunOrdersMapper.toDispatchOrder(order))
        .placement.workingCopies,
    ).toEqual({ kind: 'store', store: 'pando-eu' });
  });

  it('reads back the repository of each checkout, so the run keeps its line’s warm setup', () => {
    const order = {
      ...ORDER,
      line: 'line_1',
      spec: {
        ...ORDER.spec,
        checkouts: [
          {
            remote: 'spotlight:repository',
            repository: 'acme/widgets',
            path: 'widgets',
            setup: 'npm ci',
          },
        ],
      },
    };

    expect(
      RunOrdersMapper.toRunOrder(RunOrdersMapper.toDispatchOrder(order)).spec
        .checkouts,
    ).toEqual(order.spec.checkouts);
  });

  it('reads back where the store of an order’s run comes from', () => {
    const order = {
      ...ORDER,
      line: 'line_1',
      placement: { ...ORDER.placement, storeFollows: 'line' as const },
    };

    expect(
      RunOrdersMapper.toRunOrder(RunOrdersMapper.toDispatchOrder(order))
        .placement.storeFollows,
    ).toBe('line');
  });

  it('sends the run of an order stored before lines named stores to Spotlight’s archives', () => {
    const stored = RunOrdersMapper.toDispatchOrder(ORDER);
    const before = DispatchOrder.of({
      kind: 'run',
      runId: stored.runId,
      snapshot: {
        ...stored.snapshot,
        placement: { labelGroups: [], image: null },
      },
    });

    expect(RunOrdersMapper.toRunOrder(before).placement).toMatchObject({
      workingCopies: { kind: 'spotlight' },
      storeFollows: null,
    });
  });
});
