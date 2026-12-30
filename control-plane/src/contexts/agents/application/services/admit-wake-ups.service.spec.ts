import { AdmitWakeUps } from '@agents/application/services/admit-wake-ups.service';
import {
  AT_ONCE,
  juno,
  OneAgent,
  SpendsInMemory,
  WakeUpsInMemory,
} from '@agents/application/services/agents-in-memory.fake-spec';
import { AgentSpend } from '@agents/domain/aggregates/agent-spend.aggregate';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import {
  causeOf,
  JUNO,
  minutesAfter,
  NOON,
} from '@agents/domain/woken-agent.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { describe, expect, it } from 'vitest';

const begun = (agent: Agent | null = juno()) => {
  const agents = new OneAgent(agent);
  const wakeUps = new WakeUpsInMemory();
  const spends = new SpendsInMemory();
  const admitting = new AdmitWakeUps(
    agents.port,
    spends.port,
    wakeUps.port,
    AT_ONCE,
    { now: () => NOON, sleep: async () => {} },
  );

  return { agents, wakeUps, spends, next: () => admitting.next(JUNO.id) };
};

const spentOf = (dollars: number): AgentSpend =>
  AgentSpend.start({
    agentId: JUNO.id,
    workspaceId: JUNO.workspaceId,
    teamId: JUNO.teamId,
    month: SpendingMonth.at(NOON),
  })
    .reserve('earlier', NOON)
    .settle(
      'earlier',
      RunPrice.of(
        { amount: dollars, currency: 'USD' },
        { calls: 0, cost: null },
      ),
      NOON,
    );

describe('AdmitWakeUps', () => {
  it('lets the oldest go, reserves its cost once, and keeps the others waiting', async () => {
    const { wakeUps, spends, next } = begun();

    await wakeUps.waiting('wake_1');
    await wakeUps.waiting('wake_2', minutesAfter(1));
    await next();
    await next();

    expect(wakeUps.state('wake_1')).toBe('admitted');
    expect(wakeUps.state('wake_2')).toBe('waiting');
    expect(spends.charges).toEqual([['wake_1', 'reserved', 0.5]]);
  });

  it('lets a look back at completed tasks go last', async () => {
    const { wakeUps, next } = begun();

    await wakeUps.waiting('wake_1', NOON, causeOf('look', 'team-task-ended'));
    await wakeUps.waiting(
      'wake_2',
      minutesAfter(1),
      causeOf('question', 'task-asked'),
    );
    await next();

    expect(wakeUps.state('wake_1')).toBe('waiting');
    expect(wakeUps.state('wake_2')).toBe('admitted');
  });

  it('refuses while the agent is paused, and reserves nothing', async () => {
    const { wakeUps, spends, next } = begun(juno({ paused: true }));

    await wakeUps.waiting('wake_1');
    await next();

    expect(wakeUps.state('wake_1')).toBe('refused');
    expect(spends.stored).toEqual([]);
  });

  it.each([
    ['paused', juno({ paused: true })],
    ['at its ceiling', juno({ monthlyCeiling: MonthlyCeiling.of(1) })],
  ])(
    'answers a person while it is %s, and charges nothing',
    async (_, agent) => {
      const { wakeUps, spends, next } = begun(agent);

      await spends.port.save(spentOf(0.9));
      await wakeUps.waiting('wake_1', NOON, causeOf('tag', 'task-tagged'));
      await next();

      expect(wakeUps.state('wake_1')).toBe('admitted');
      expect(spends.charges).toEqual([['earlier', 'settled', 0.9]]);
    },
  );

  it('answers a person before it goes on with its own work', async () => {
    const { wakeUps, next } = begun();

    await wakeUps.waiting('wake_1');
    await wakeUps.waiting(
      'wake_2',
      minutesAfter(1),
      causeOf('tag', 'task-tagged'),
    );
    await next();

    expect(wakeUps.state('wake_1')).toBe('waiting');
    expect(wakeUps.state('wake_2')).toBe('admitted');
  });

  it('answers a question of a task before the rest, and after a person', async () => {
    const { wakeUps, next } = begun();

    await wakeUps.waiting('wake_1');
    await wakeUps.waiting(
      'wake_2',
      minutesAfter(1),
      causeOf('asked', 'task-asked'),
    );
    await wakeUps.waiting(
      'wake_3',
      minutesAfter(2),
      causeOf('asked later', 'task-asked'),
    );
    await next();

    expect(wakeUps.state('wake_2')).toBe('admitted');

    const over = async (id: string): Promise<void> => {
      const working = wakeUps.one((each) => each.id.value === id);

      if (working) {
        await wakeUps.port.save(working.end('spoke', NOON));
      }
    };

    await over('wake_2');
    await wakeUps.waiting(
      'wake_4',
      minutesAfter(3),
      causeOf('tag', 'task-tagged'),
    );
    await next();
    expect(wakeUps.state('wake_4')).toBe('admitted');

    await over('wake_4');
    await next();
    expect(wakeUps.state('wake_3')).toBe('admitted');
    expect(wakeUps.state('wake_1')).toBe('waiting');
  });

  it('lets three questions go at once, and one other beside them', async () => {
    const { wakeUps, spends, next } = begun();
    const aside = (id: string, minutes: number) =>
      wakeUps.waiting(
        id,
        minutesAfter(minutes),
        causeOf(id, 'task-asked'),
        WakeUpPlace.question(id),
      );

    await aside('question_1', 0);
    await aside('question_2', 1);
    await aside('question_3', 2);
    await aside('question_4', 3);
    await wakeUps.waiting('wake_1', minutesAfter(4));
    await next();

    expect(
      wakeUps.stored
        .filter((each) => each.state === 'admitted')
        .map((each) => [each.id.value, each.lane]),
    ).toEqual([
      ['question_1', 1],
      ['question_2', 2],
      ['question_3', 3],
      ['wake_1', 0],
    ]);
    expect(wakeUps.state('question_4')).toBe('waiting');
    expect(spends.charges).toHaveLength(4);
  });

  it('counts a question that a server of an older release let go as the other work', async () => {
    const { wakeUps, next } = begun();
    const question = await wakeUps.waiting(
      'question_1',
      NOON,
      causeOf('question_1', 'task-asked'),
      WakeUpPlace.question('question_1'),
    );

    await wakeUps.port.save(question.admit(0, NOON));
    await wakeUps.waiting(
      'question_2',
      NOON,
      causeOf('question_2', 'task-asked'),
      WakeUpPlace.question('question_2'),
    );
    await wakeUps.waiting('wake_1');
    await next();

    expect(wakeUps.state('question_2')).toBe('admitted');
    expect(wakeUps.state('wake_1')).toBe('waiting');
  });

  it('works on one thing at a time in each chat', async () => {
    const { wakeUps, next } = begun();

    await wakeUps.waiting('wake_1');
    await next();
    await wakeUps.waiting(
      'wake_2',
      minutesAfter(1),
      causeOf('asked', 'task-asked'),
    );
    await next();

    expect(wakeUps.state('wake_2')).toBe('waiting');
  });

  it('lets only as many questions go as there is room for', async () => {
    const { wakeUps, next } = begun(
      juno({ monthlyCeiling: MonthlyCeiling.of(1) }),
    );

    for (const id of ['question_1', 'question_2', 'question_3']) {
      await wakeUps.waiting(
        id,
        NOON,
        causeOf(id, 'task-asked'),
        WakeUpPlace.question(id),
      );
    }

    await next();

    expect(wakeUps.stored.map((each) => each.state)).toEqual([
      'admitted',
      'admitted',
      'waiting',
    ]);
  });

  it('gives a question the room that was reserved for one that it goes before', async () => {
    const { wakeUps, spends, next } = begun(
      juno({ monthlyCeiling: MonthlyCeiling.of(1) }),
    );
    const { lockOf } = wakeUps.port;
    let asked = false;

    await spends.port.save(spentOf(0.1));
    await wakeUps.waiting('wake_1');
    wakeUps.port.lockOf = async (agentId) => {
      if (!asked) {
        asked = true;
        await wakeUps.waiting(
          'wake_2',
          minutesAfter(1),
          causeOf('asked', 'task-asked'),
        );
      }
      await lockOf(agentId);
    };
    await next();

    expect(wakeUps.state('wake_2')).toBe('admitted');
    expect(wakeUps.state('wake_1')).toBe('waiting');
    expect(spends.charges).toEqual([
      ['earlier', 'settled', 0.1],
      ['wake_2', 'reserved', 0.5],
    ]);
  });

  it('gives back what it reserved for a question that is closed meanwhile, when only a person is left', async () => {
    const { wakeUps, spends, next } = begun();
    const { lockOf } = wakeUps.port;
    const both = (
      await wakeUps.waiting('wake_1', NOON, causeOf('asked', 'task-asked'))
    ).join(causeOf('tag', 'task-tagged'), NOON);
    let closed = false;

    await wakeUps.port.save(both);
    wakeUps.port.lockOf = async (agentId) => {
      if (!closed) {
        closed = true;
        const waiting = await wakeUps.port.withId(both.id);

        await wakeUps.port.save(present(waiting).questionClosed('asked', NOON));
      }
      await lockOf(agentId);
    };
    await next();

    expect(wakeUps.state('wake_1')).toBe('admitted');
    expect(spends.charges).toEqual([]);
  });

  it('keeps what is reserved when a question joins and another server lets it go meanwhile', async () => {
    const { wakeUps, spends, next } = begun();
    const { lockOf } = wakeUps.port;
    const tagged = await wakeUps.waiting(
      'wake_1',
      NOON,
      causeOf('tag', 'task-tagged'),
    );
    let gone = false;

    await spends.port.save(spentOf(0.1).reserve('wake_1', NOON));
    wakeUps.port.lockOf = async (agentId) => {
      if (!gone) {
        gone = true;
        await wakeUps.port.save(
          tagged.join(causeOf('asked', 'task-asked'), NOON).admit(1, NOON),
        );
      }
      await lockOf(agentId);
    };
    await next();

    expect(spends.charges).toContainEqual(['wake_1', 'reserved', 0.5]);
  });

  it('looks again when a person asks elsewhere after it was judged', async () => {
    const { wakeUps, next } = begun();
    const { lockOf } = wakeUps.port;
    let asked = false;

    await wakeUps.waiting('wake_1');
    wakeUps.port.lockOf = async (agentId) => {
      if (!asked) {
        asked = true;
        await wakeUps.waiting(
          'wake_2',
          minutesAfter(1),
          causeOf('tag', 'task-tagged'),
        );
      }
      await lockOf(agentId);
    };
    await next();

    expect(wakeUps.state('wake_1')).toBe('waiting');
    expect(wakeUps.state('wake_2')).toBe('admitted');
  });

  it('looks again when a person joined after it was judged', async () => {
    const { wakeUps, next } = begun(juno({ paused: true }));
    const { lockOf } = wakeUps.port;
    const waiting = await wakeUps.waiting('wake_1');
    let joined = false;

    wakeUps.port.lockOf = async (agentId) => {
      if (!joined) {
        joined = true;
        await wakeUps.port.save(
          waiting.join(causeOf('tag', 'task-tagged'), NOON),
        );
      }
      await lockOf(agentId);
    };
    await next();

    expect(wakeUps.state('wake_1')).toBe('admitted');
  });

  it('charges a wake-up in full that something else caused too', async () => {
    const { wakeUps, spends, next } = begun();
    const waiting = await wakeUps.waiting('wake_1');

    await wakeUps.port.save(waiting.join(causeOf('tag', 'task-tagged'), NOON));
    await next();

    expect(spends.charges).toEqual([['wake_1', 'reserved', 0.5]]);
  });

  it('refuses without room under the ceiling, and tells the team once', async () => {
    const { wakeUps, spends, next } = begun(
      juno({ monthlyCeiling: MonthlyCeiling.of(1) }),
    );

    await wakeUps.waiting('wake_1');
    await next();

    const month = firstOf(spends.stored);

    if (!month) {
      throw new Error('Nothing was reserved');
    }

    await spends.port.save(
      month.settle(
        'wake_1',
        RunPrice.of({ amount: 0.9, currency: 'USD' }, { calls: 0, cost: null }),
        NOON,
      ),
    );

    const first = firstOf(wakeUps.stored);

    if (first) {
      await wakeUps.port.save(first.end('spoke', NOON));
    }

    await wakeUps.waiting('wake_2');
    await next();
    await wakeUps.waiting('wake_3');
    await next();

    expect(wakeUps.state('wake_2')).toBe('refused');
    expect(
      spends.kinds.filter((kind) => kind === 'agent-spend.ceiling-reached'),
    ).toHaveLength(1);
  });

  it('keeps the last part of the ceiling for questions of tasks', async () => {
    const { wakeUps, spends, next } = begun(
      juno({ monthlyCeiling: MonthlyCeiling.of(2) }),
    );

    await spends.port.save(spentOf(1.2));
    await wakeUps.waiting('wake_1');
    await wakeUps.waiting(
      'wake_2',
      minutesAfter(1),
      causeOf('look', 'team-task-ended'),
    );
    await next();
    await next();

    expect(wakeUps.state('wake_1')).toBe('refused');
    expect(wakeUps.state('wake_2')).toBe('refused');
    expect(
      spends.kinds.filter((kind) => kind === 'agent-spend.rest-began'),
    ).toHaveLength(1);

    const routine = await wakeUps.waiting('wake_3');

    await wakeUps.port.save(routine.join(causeOf('asked', 'task-asked'), NOON));
    await next();

    expect(wakeUps.state('wake_3')).toBe('admitted');
    expect(spends.kinds).not.toContain('agent-spend.ceiling-reached');
  });

  it('looks at the room again for one that had its reservation before, and gives that back', async () => {
    const { agents, wakeUps, spends, next } = begun();

    await wakeUps.waiting('wake_1');
    await spends.port.save(spentOf(0.9).reserve('wake_1', NOON));
    agents.stored = juno({ monthlyCeiling: MonthlyCeiling.of(1) });
    await next();

    expect(wakeUps.state('wake_1')).toBe('refused');
    expect(spends.charges).toEqual([['earlier', 'settled', 0.9]]);
  });

  it('does not count its own reservation beside itself', async () => {
    const { wakeUps, spends, next } = begun(
      juno({ monthlyCeiling: MonthlyCeiling.of(2) }),
    );

    await wakeUps.waiting('wake_1');
    await spends.port.save(spentOf(1).reserve('wake_1', NOON));
    await next();

    expect(wakeUps.state('wake_1')).toBe('admitted');
  });

  it('takes back what a look reserved that other work overtook', async () => {
    const { wakeUps, spends, next } = begun(
      juno({ monthlyCeiling: MonthlyCeiling.of(1) }),
    );

    await wakeUps.waiting('wake_1', NOON, causeOf('look', 'team-task-ended'));
    await spends.port.save(spentOf(0.2).reserve('wake_1', NOON));
    await wakeUps.waiting(
      'wake_2',
      minutesAfter(1),
      causeOf('question', 'task-asked'),
    );
    await next();

    expect(wakeUps.state('wake_1')).toBe('waiting');
    expect(wakeUps.state('wake_2')).toBe('admitted');
    expect(spends.charges).toEqual([
      ['earlier', 'settled', 0.2],
      ['wake_2', 'reserved', 0.5],
    ]);
  });

  it.each([
    ['refused', (each: WakeUp) => each.refuse('paused', NOON)],
    ['cancelled', (each: WakeUp) => each.cancel('conversation-gone', NOON)],
  ])(
    'reserves nothing for one that another server %s after it was read, and lets the next one go',
    async (_, closed) => {
      const { agents, wakeUps, spends, next } = begun(
        juno({ monthlyCeiling: MonthlyCeiling.of(2) }),
      );

      await spends.port.save(spentOf(1));
      const waiting = await wakeUps.waiting('wake_1');
      let isOver = false;

      await wakeUps.waiting('wake_2', minutesAfter(1));
      agents.port.locked = async () => {
        if (!isOver) {
          isOver = true;
          await wakeUps.port.save(closed(waiting));
        }

        return agents.stored;
      };
      await next();

      expect(wakeUps.state('wake_2')).toBe('admitted');
      expect(spends.charges).toEqual([
        ['earlier', 'settled', 1],
        ['wake_2', 'reserved', 0.5],
      ]);
    },
  );

  it('charges the month in which it goes, not the one in which it had its reservation', async () => {
    const { wakeUps, spends, next } = begun();

    await wakeUps.waiting('wake_1');
    await spends.port.save(
      AgentSpend.start({
        agentId: JUNO.id,
        workspaceId: JUNO.workspaceId,
        teamId: JUNO.teamId,
        month: SpendingMonth.at(new Date(NOON.getTime() - 40 * 86_400_000)),
      }).reserve('wake_1', NOON),
    );
    await next();

    expect(wakeUps.state('wake_1')).toBe('admitted');
    expect(spends.stored.map((each) => each.charges.length)).toEqual([0, 1]);
  });

  it('stores nothing about an agent that was deleted meanwhile', async () => {
    const { agents, wakeUps, spends, next } = begun();

    await wakeUps.waiting('wake_1');
    // It is still there when the wake-up is read, and gone when the reservation takes its lock.
    agents.port.withId = async () => juno();
    agents.stored = null;
    await next();

    expect(spends.stored).toEqual([]);
    expect(wakeUps.state('wake_1')).toBe('waiting');
  });
});
